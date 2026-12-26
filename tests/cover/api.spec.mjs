import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import jpeg from 'jpeg-js';
import { test } from '../nickname/fixtures.mjs';
import { local, device, check } from '../../scripts/account-checks.mjs';
import {
  organizer,
  upload,
  publicBytes,
  verifySaved,
} from '../../scripts/cover-checks.mjs';

// 两种可完整解码的小图用于精确造边界，真实摄影走独立的 Edge 流程。
function pixel(shade) {
  const data = Buffer.alloc(16 * 16 * 4, shade);
  return jpeg.encode({ data, width: 16, height: 16 }, 80).data;
}
const a = pixel(31);
const b = pixel(190);
const limit = 120 * 1024;
function padded(image, size) {
  const blocks = [image.subarray(0, 2)];
  for (let remaining = size - image.length; remaining > 0;) {
    const n = Math.min(60000, remaining);
    const block = Buffer.alloc(n);
    block.writeUInt16BE(0xfffe, 0);
    block.writeUInt16BE(n - 2, 2);
    blocks.push(block);
    remaining -= n;
  }
  const result = Buffer.concat([...blocks, image.subarray(2)]);
  check(
    result.length === size &&
      jpeg.decode(result, { tolerantDecoding: false }).width === 16,
  );
  return result;
}
const record = (db, id) =>
  db.prepare('SELECT * FROM activity_covers WHERE activity_id=?').get(id);
function verifyDb(db, id, version, bytes) {
  const row = record(db, id);
  const { n } = db
    .prepare(
      "SELECT count(*) n FROM activity_requests WHERE activity_id=? AND operation='cover'",
    )
    .get(id);
  const { m } = db
    .prepare('SELECT count(*) m FROM activity_covers WHERE activity_id=?')
    .get(id);
  console.log('有效图片/版本/上传回执', m, row?.version ?? 0, n);
  check(
    m === (version ? 1 : 0) && n === version && (row?.version ?? 0) === version,
  );
  if (bytes) check(Buffer.from(row.jpeg).equals(bytes));
}
function stable(db, id) {
  return [
    db.prepare('SELECT * FROM activities WHERE id=?').get(id),
    db.prepare('SELECT * FROM enrollments ORDER BY id').all(),
    db
      .prepare(
        "SELECT * FROM activity_requests WHERE operation='create' ORDER BY request_id",
      )
      .all(),
  ];
}

test('精确 120 KiB 有效，超限、冒充、截断、损坏、异常尺寸拒绝且不改变旧图', async ({
  db,
}) => {
  const { send, id } = await organizer(local);
  const before = stable(db, id);
  const exact = padded(a, limit);
  const endpoint = local + '/api/activities/' + id + '/cover';
  check((await fetch(endpoint)).status === 404);
  const original = upload(send, id, exact);
  verifySaved(await original.put(), id, original.key, 1);
  await publicBytes(local, id, 1, exact);
  const latest = await fetch(endpoint);
  check(
    latest.status === 200 &&
      Buffer.from(await latest.arrayBuffer()).equals(exact),
  );
  check((await fetch(endpoint + '?v=1&v=2')).status === 400);
  const frame = a.indexOf(Buffer.from([255, 192]));
  const scan = a.indexOf(Buffer.from([255, 218]));
  check(frame > 0 && scan > frame);
  const wide = Buffer.from(a);
  wide.writeUInt16BE(65535, frame + 7);
  const broken = Buffer.from(a);
  broken.writeUInt16BE(1, frame + 2);
  const badIcc = Buffer.concat([
    a.subarray(0, 2),
    Buffer.from([255, 226, 0, 4, 0, 0]),
    a.subarray(2),
  ]);
  const noScan = Buffer.concat([
    a.subarray(0, scan + 15),
    Buffer.from([255, 217]),
  ]);
  for (const [body, status] of [
    [padded(a, limit + 1), 413],
    [wide, 413],
    [Buffer.from('fake'), 415],
    [Buffer.from([255, 216, 0, 0, 255, 217]), 422],
    [a.subarray(0, -3), 422],
    [broken, 422],
    [badIcc, 422],
    [noScan, 422],
    [Buffer.concat([a, b]), 422],
  ])
    await upload(send, id, body, 1).put(status);
  await upload(send, id, b, 1).put(415, { 'Content-Type': 'image/png' });
  verifyDb(db, id, 1, exact);
  check(isDeepStrictEqual(before, stable(db, id)));
  console.log('合法边界/多一字节', exact.length, limit + 1);
});

test('同编号并发只成功落库一次，两个替换竞争一个版本，丢包核对与历史重放', async ({
  db,
}) => {
  const { send, id, form } = await organizer(local, true);
  const before = stable(db, id);
  const one = upload(send, id, a);
  await one.confirm(404);
  await Promise.all(
    Array.from({ length: 6 }, async () =>
      verifySaved(await one.put(), id, one.key, 1),
    ),
  );
  verifyDb(db, id, 1, a);
  await upload(send, id, b, 0, one.key).put(409);
  await upload(send, id, b, 0, one.key).confirm(409);
  await upload(send, id, a, 1, one.key).put(409);
  await upload(send, id, a, 1, form.requestId).put(409);
  await send('GET', 'activities/requests/' + one.key, 404);
  await send('POST', 'activities', 409, { ...form, requestId: one.key });
  const later = upload(send, id, b, 1);
  const race = [upload(send, id, a, 1), upload(send, id, b, 1)];
  const responses = await Promise.all(race.map((op) => op.put([200, 409])));
  check(
    responses
      .map((x) => x.status)
      .sort()
      .join() === '200,409',
  );
  const winner = responses.findIndex((r) => r.status === 200);
  const bytes = [a, b][winner];
  check(responses[1 - winner].code === 'COVER_VERSION_CONFLICT');
  await later.put(409);
  await later.confirm(404);
  verifySaved(await one.put(), id, one.key, 1);
  verifySaved(await one.confirm(), id, one.key, 1);
  verifyDb(db, id, 2, bytes);
  await publicBytes(local, id, 1, null);
  await publicBytes(local, id, 2, bytes);
  // 丢弃已提交的响应，只用原文件、编号和原预期版本核对。
  const lost = upload(send, id, b, 2);
  await lost.put();
  verifySaved(await lost.confirm(), id, lost.key, 3);
  verifySaved(await lost.put(), id, lost.key, 3);
  verifyDb(db, id, 3, b);
  check(isDeepStrictEqual(before, stable(db, id)));
});

test('匿名、跨站、冒用身份、无主、他人、不同活动或过期会话均不能复用成果', async ({
  db,
}) => {
  const { send, id, form } = await organizer(local);
  const other = await organizer(local, true);
  const own2 = (
    await send('POST', 'activities', 201, { ...form, requestId: randomUUID() })
  ).data.activityId;
  const first = upload(send, id, a);
  await first.put(403, { Origin: 'https://example.invalid' });
  await first.put(403, { 'Sec-Fetch-Site': 'cross-site' });
  await first.put(400, { 'X-User-Id': 'other' });
  await send('PUT', first.path + '?organizerId=fake', 400, a, {
    'X-Cover-Version': '0',
    'X-Upload-Id': first.key,
  });
  await upload(device(local), id, b).put(401);
  await upload(send, 'pickup-basketball', a).put(403);
  await upload(other.send, id, b).put(403);
  verifyDb(db, id, 0);
  await first.put();
  await upload(other.send, id, a, 0, first.key).confirm(403);
  for (const [client, target] of [
    [send, own2],
    [other.send, other.id],
  ]) {
    const reused = upload(client, target, a, 0, first.key);
    await reused.put(409);
    await reused.confirm(404);
    verifyDb(db, target, 0);
  }
  db.prepare(
    'UPDATE sessions SET expires_at=0 WHERE user_id=(SELECT organizer_id FROM activities WHERE id=?)',
  ).run(id);
  await upload(send, id, b, 1).put(401);
  await first.confirm(401);
  verifyDb(db, id, 1, a);
});

test('实际触发器失败与忽略写入均不产生半张图或空回执，可原号重试', async ({
  db,
}) => {
  const { send, id } = await organizer(local);
  const before = stable(db, id);
  const one = upload(send, id, a);
  const next = upload(send, id, b, 1);
  async function fault(action, outcome, op) {
    db.exec(
      'CREATE TRIGGER fail_cover BEFORE ' +
        action +
        ' BEGIN SELECT RAISE(' +
        outcome +
        '); END',
    );
    try {
      await op.put(503);
      await op.confirm(404);
    } finally {
      db.exec('DROP TRIGGER fail_cover');
    }
  }
  await fault('INSERT ON activity_covers', 'IGNORE', one);
  verifyDb(db, id, 0);
  await one.put();
  for (const action of [
    'UPDATE ON activity_covers',
    'INSERT ON activity_requests',
  ]) {
    for (const outcome of ['IGNORE', "ABORT,'failed'"]) {
      await fault(action, outcome, next);
      verifyDb(db, id, 1, a);
      check(isDeepStrictEqual(before, stable(db, id)));
    }
  }
  await next.put();
  verifyDb(db, id, 2, b);
});
