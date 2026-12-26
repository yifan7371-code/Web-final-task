import { isDeepStrictEqual } from 'node:util';
import jpeg from 'jpeg-js';
import { test } from '../nickname/fixtures.mjs';
import { local, check } from '../../scripts/account-checks.mjs';
import {
  organizer,
  upload,
  publicBytes,
  verifySaved,
} from '../../scripts/cover-checks.mjs';
import { localPhotos } from '../../scripts/cover-photos.mjs';

function examples(court) {
  // 在内存复制一个完整的 APP2，第二个反例仍从未改动的同一份球场 JPEG 出发。
  const start = court.indexOf(Buffer.from('ICC_PROFILE\0')) - 4;
  check(start > 0 && court.readUInt16BE(start) === 0xffe2);
  const length = court.readUInt16BE(start + 2);
  const end = start + length + 2;
  check(length === 472 && court.readUInt16BE(start + 16) === 0x0101);
  const duplicate = Buffer.concat([
    court.subarray(0, end),
    court.subarray(start, end),
    court.subarray(end),
  ]);
  const inconsistent = Buffer.from(court);
  inconsistent[start + 17] = 2;
  const extra = (tail) =>
    Buffer.concat([court.subarray(0, -2), tail, court.subarray(-2)]);
  return [
    ['重复单段 ICC', duplicate],
    ['扫描多出 50 字节', extra(Buffer.alloc(50, 0x14))],
    ['扫描多出 1 字节', extra(Buffer.of(0))],
    ['扫描多出转义字节', extra(Buffer.of(255, 0))],
    ['扫描多出混合数据', extra(Buffer.from([9, 3, 200, 0, 33, 255, 0, 220]))],
    ['ICC 总段数不一致', inconsistent],
  ];
}

function snapshot(db, id) {
  return {
    image: db
      .prepare('SELECT * FROM activity_covers WHERE activity_id=?')
      .get(id),
    activities: db.prepare('SELECT * FROM activities ORDER BY id').all(),
    receipts: db
      .prepare('SELECT * FROM activity_requests ORDER BY request_id')
      .all(),
  };
}

async function rejected(db, owner, name, bytes, version) {
  const { send, id } = owner;
  const before = snapshot(db, id);
  const attempt = upload(send, id, bytes, version);
  // 修前也逐个收集实际响应和独立数据库计数；只有拒绝、无回执、原记录不变才算通过。
  const put = await attempt.put([200, 422]);
  const receipt = await attempt.confirm([200, 404]);
  const after = snapshot(db, id);
  const same = isDeepStrictEqual(before, after);
  const current = after.image?.version ?? 0;
  const expected = current === version ? before.image?.jpeg : bytes;
  await publicBytes(
    local,
    id,
    current || 1,
    expected ? Buffer.from(expected) : null,
  );
  console.log(
    name,
    '原版本/PUT/查回执/当前版本/活动增量/回执增量/库未变/匿名字节一致',
    version,
    put.status,
    receipt.status,
    current,
    after.activities.length - before.activities.length,
    after.receipts.length - before.receipts.length,
    same,
    true,
  );
  const ok =
    put.status === 422 &&
    put.code === 'INVALID_COVER' &&
    receipt.status === 404 &&
    receipt.code === 'REQUEST_NOT_FOUND' &&
    same;
  return { ok, key: attempt.key };
}

async function corrected(db, owner, version, key, bytes) {
  const { send, id } = owner;
  const pending = upload(send, id, bytes, version, key);
  const before = snapshot(db, id);
  verifySaved(await pending.put(), id, key, version + 1);
  verifySaved(await pending.confirm(), id, key, version + 1);
  const saved = snapshot(db, id);
  verifySaved(await pending.put(), id, key, version + 1);
  check(
    isDeepStrictEqual(saved, snapshot(db, id)) &&
      isDeepStrictEqual(before.activities, saved.activities),
  );
  check(
    saved.receipts.length === before.receipts.length + 1 &&
      saved.image.version === version + 1 &&
      saved.image.upload_id === key,
  );
  check(Buffer.from(saved.image.jpeg).equals(bytes));
  await publicBytes(local, id, version + 1, bytes);
}

test('球场实拍图拒绝重复 ICC 和扫描冗余，首传与换图均可原号更正并重放', async ({
  db,
}) => {
  let photos;
  try {
    photos = await localPhotos([
      process.env.COVER_SPORT,
      process.env.COVER_SKY,
    ]);
  } catch {
    throw new Error('未能在本机转换两张指定照片。');
  }
  const [court, sky] = photos;
  const results = [];
  for (const [name, bad] of examples(court)) {
    // 每个失败样例独立建场，防止旧版错误写入污染下一次的预期版本。
    for (const version of [1, 0]) {
      const owner = await organizer(local);
      if (version) await upload(owner.send, owner.id, sky).put();
      const attempt = await rejected(db, owner, name, bad, version);
      results.push(attempt.ok);
      if (attempt.ok) await corrected(db, owner, version, attempt.key, court);
    }
  }
  console.log(
    '异常请求/完整拒绝后原号更正与重放',
    results.length,
    results.filter(Boolean).length,
  );
  check(results.length === 12 && results.every(Boolean));
});

function segment(marker, payload) {
  const length = payload.length + 2;
  return [255, marker, length >>> 8, length & 255, ...payload];
}

// 构造小型灰度基线 JPEG。使用已知码长精确控制结束位，独立用完整解码器验证样本。
function gray(width, scan, stuffed = false) {
  const zeros = Array(15).fill(0);
  const dc = [0, 1, ...zeros, 0];
  const ac = stuffed
    ? [16, 1, 1, ...zeros.slice(1), 0xf0, 0xe8]
    : [16, 1, ...zeros, 0];
  return Buffer.from([
    255,
    216,
    ...segment(0xdb, [0, ...Array(64).fill(1)]),
    ...segment(0xc0, [8, 0, 1, 0, width, 1, 1, 0x11, 0]),
    ...segment(0xc4, [...dc, ...ac]),
    ...segment(0xda, [1, 1, 0, 0, 63, 0]),
    ...scan,
    255,
    217,
  ]);
}

test('合法整字节、补位和 FF 00 转义可解码且可上传，错误补位和截断拒绝', async ({
  db,
}) => {
  const owner = await organizer(local);
  // 一个全零块只占两位；四个块整字节结束。末例的第 63 个系数使用 8 位幅值，最后一字节需转义。
  const valid = [
    [25, gray(25, [0])],
    [1, gray(1, [63])],
    [1, gray(1, [11, 255, 0], true)],
  ];
  let version = 0;
  for (const [width, bytes] of valid) {
    const decoded = jpeg.decode(bytes, {
      useTArray: true,
      tolerantDecoding: false,
    });
    check(decoded.width === width && decoded.height === 1);
    const op = upload(owner.send, owner.id, bytes, version);
    verifySaved(await op.put(), owner.id, op.key, ++version);
    await publicBytes(local, owner.id, version, bytes);
  }
  console.log('合法结尾样本解码和原字节回读通过', version);
  for (const bytes of [
    gray(1, [62]),
    gray(25, [0, 0]),
    gray(1, [11, 255], true),
  ]) {
    const result = await rejected(db, owner, '无效末尾', bytes, version);
    check(result.ok);
  }
});
