import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import jpeg from 'jpeg-js';
import { test } from '../nickname/fixtures.mjs';
import { check, device, local, sample } from '../../scripts/account-checks.mjs';
import { draft, member } from '../../scripts/creation-checks.mjs';
import { publicBytes, upload } from '../../scripts/cover-checks.mjs';
import {
  command,
  act,
  lookup,
  details,
  createEvent,
  exitCommand,
  pathFor,
} from '../../scripts/enrollment-checks.mjs';

const people = (n) =>
  Promise.all(Array.from({ length: n }, () => member(local)));
const size = (db, id, table) =>
  db.prepare('SELECT COUNT(*) n FROM ' + table + ' WHERE activity_id=?').get(id)
    .n;
const facts = (db, id) =>
  ['enrollments', 'activity_requests', 'enrollment_notifications'].map(
    (table) => size(db, id, table),
  );
function capture(db, id) {
  return [
    'SELECT * FROM activities WHERE id=?',
    'SELECT * FROM enrollments WHERE activity_id=?',
    'SELECT * FROM activity_requests WHERE activity_id=?',
    'SELECT * FROM enrollment_notifications WHERE activity_id=?',
    'SELECT * FROM enrollment_results WHERE request_id IN (SELECT request_id FROM activity_requests WHERE activity_id=?)',
  ].map((sql) => db.prepare(sql).all(id));
}
const op = async (send, id, which = 'enroll') =>
  act(send, id, command((await details(send, id)).rev, which));
const leave = async (send, id) =>
  act(send, id, await exitCommand(send, id), 200);

test('双会话并发报重叠场次只能成功一次，首尾相接可连报，非法输入、已开始、取消和失效会话拒绝', async ({
  db,
}) => {
  const owner = await member(local);
  const account = sample();
  const a = device(local),
    b = device(local);
  const who = (await a('POST', 'users', 201, account)).data.id;
  await b('POST', 'session', 200, {
    username: account.username,
    password: account.password,
  });
  const base = Date.now() + 172800000;
  const make = (offset = 0) =>
    createEvent(owner, {
      startTime: base + offset,
      endTime: base + offset + 3600000,
      capacity: 2,
    });
  const ids = await Promise.all([make(), make()]);
  const outcomes = await Promise.all(
    [a, b].map((send, i) => act(send, ids[i], command(1), [201, 409])),
  );
  const success = outcomes.findIndex((r) => r.status === 201);
  check(success >= 0 && outcomes[1 - success].code === 'TIME_CONFLICT');
  check(
    facts(db, ids[success]).join() === '1,2,0' &&
      facts(db, ids[1 - success]).join() === '0,1,0',
  );
  const id = ids[success];
  check((await act(a, id, command(2), 409)).code === 'ALREADY_JOINED');
  await act(b, await make(-3600000), command(1));
  await act(a, await make(3600000), command(1));
  const other = await make(7200000);
  check(
    (await act(a, other, command(1, 'waitlist'), 409)).code ===
      'SEATS_AVAILABLE',
  );
  await act(device(local), other, command(1), 401);
  await a('POST', pathFor(other), 403, command(1), {
    Origin: 'https://invalid.example',
  });
  for (const field of [
    'actor',
    'userId',
    'now',
    'status',
    'queueNo',
    'checkInEnabled',
  ])
    await act(a, other, { ...command(1), [field]: 1 }, 400);
  await a('DELETE', pathFor(id) + '/me', 415);
  await a('DELETE', pathFor(id) + '/me', 400, {});
  await a('DELETE', pathFor(id) + '/me', 403, await exitCommand(a, id), {
    Origin: 'https://invalid.example',
  });
  db.prepare("UPDATE activities SET status='cancelled' WHERE id=?").run(other);
  check((await act(a, other, command(1), 409)).code === 'ACTIVITY_CANCELLED');
  db.prepare(
    "UPDATE activities SET status='open',start_time=1,end_time=2 WHERE id=?",
  ).run(other);
  check((await act(a, other, command(1), 409)).code === 'ACTIVITY_STARTED');
  const exit = await exitCommand(a, id);
  db.prepare('UPDATE sessions SET expires_at=0 WHERE user_id=?').run(who);
  await act(a, id, exit, 401);
  await act(b, other, command(1), 401);
  check(facts(db, other).join() === '0,1,0');
  console.log('撞期并发 201/409，左右相邻均 201，过期会话 401。');
});

test('同号并发、跨账号跨操作、旧退出迟到、重报隔离和已有封面', async ({
  db,
}) => {
  const [a, b] = await people(2);
  const form = { ...draft(true), capacity: 1 };
  const id = (await a('POST', 'activities', 201, form)).data.activityId;
  const id2 = await createEvent(a);
  // 8×8 的本样本已整字节结束，jpeg-js 编码器仍额外填了一个 FF 00，必须拒绝。
  const padded = jpeg.encode(
    { width: 8, height: 8, data: Buffer.alloc(8 * 8 * 4, 60) },
    82,
  ).data;
  await upload(a, id, padded).put(422);
  const image = jpeg.encode(
    { width: 16, height: 16, data: Buffer.alloc(16 * 16 * 4, 31) },
    80,
  ).data;
  const cover = upload(a, id, image);
  await cover.put();
  const cmd = command(1);
  const results = await Promise.all(
    [1, 2, 3].map(() => act(a, id, cmd, [200, 201])),
  );
  check(
    results
      .map((r) => r.status)
      .sort()
      .join() === '200,200,201',
  );
  check(results.every((r) => isDeepStrictEqual(r.data, results[0].data)));
  const first = results[0].data;
  for (const bad of [
    { ...cmd, expectedRev: 2 },
    { ...cmd, operation: 'waitlist' },
    { ...cmd, requestId: form.requestId },
    { ...cmd, requestId: cover.key },
  ]) {
    check((await act(a, id, bad, 409)).code === 'REQUEST_CONFLICT');
  }
  await act(a, id2, cmd, 409);
  await act(b, id, cmd, 409);
  await lookup(b, id, cmd, 404);
  await lookup(a, id2, cmd, 404);
  await a('GET', 'activities/requests/' + cmd.requestId, 404);
  await upload(a, id, image, 1, cmd.requestId).put(409);
  await a('POST', 'activities', 409, { ...draft(), requestId: cmd.requestId });
  const exit = await exitCommand(a, id);
  await act(b, id, exit, 409);
  await act(a, id2, { ...exit, expectedRev: 1 }, 409);
  await act(a, id, { ...exit, joinRequestId: randomUUID() }, 409);
  await act(a, id, exit, 200);
  const next = (await act(a, id, command(3))).data;
  check(next.enrollmentId !== first.enrollmentId);
  await act(a, id, exit, 200);
  await act(a, id, { ...exit, requestId: randomUUID(), expectedRev: 4 }, 409);
  check((await exitCommand(a, id)).enrollmentId === next.enrollmentId);
  check((await act(a, id, cmd, 200)).data.enrollmentId === first.enrollmentId);
  const registration = await exitCommand(a, id);
  await op(b, id, 'waitlist');
  await act(a, id, registration, 409);
  await leave(a, id);
  const current = await details(b, id);
  check(
    current.coverVersion === 1 &&
      current.rev === 6 &&
      current.enrolled === 1 &&
      current.title === form.title &&
      current.checkInEnabled &&
      current.participation.status === 'enrolled' &&
      current.location === form.location &&
      current.startTime === form.startTime,
  );
  await publicBytes(local, id, 1, image);
  check(facts(db, id).join() === '3,7,1');
  console.log(
    '同号 201/200/200，重报后原退出无影响。含创建和封面共 7 条回执，通知 1 条。',
  );
});

// 同一隔离库的注册和登录共用来源限额。仅复用真实会话，场次、日期及请求编号不复用。
// 每次先查所有人的真实日程（包括退出历史），证明本组时段不依赖前一组退出成功。
let group;
async function independent(day, db) {
  group ??= people(4);
  const members = await group;
  const start = Date.now() + day * 86400000;
  const ids = new Set(),
    history = new Map();
  for (const send of members) {
    ids.add((await send('GET', 'session', 200)).data.id);
    const { items } = (await send('GET', 'me/schedule', 200)).data;
    for (const item of items) {
      check(item.endTime <= start || item.startTime >= start + 3600000);
      history.set(item.id, capture(db, item.id));
    }
  }
  check(ids.size === 4);
  // 释放时会跨场尝试递补，连同旧场的通知、回执一起比对。
  function verify() {
    for (const [id, saved] of history)
      check(isDeepStrictEqual(saved, capture(db, id)));
    console.log(
      '独立时段偏移天数、真实身份、旧场不变数量',
      day,
      ids.size,
      history.size,
    );
  }
  return { members, start, verify };
}
async function photoGroup(a, b, host, startTime) {
  const times = { startTime, endTime: startTime + 3600000 };
  const photo = await createEvent(host, {
    ...times,
    title: '摄影社',
    waitlistLimit: 2,
  });
  const gear = await createEvent(host, {
    ...times,
    title: '器材交流会',
    capacity: 2,
  });
  await op(host, photo);
  await op(a, photo, 'waitlist');
  await op(b, photo, 'waitlist');
  return { photo, gear };
}
test('摄影社双方碰撞跳过，退出器材交流会后立即递补，另一人顺位动态前移', async ({
  db,
}) => {
  const {
    members: [a, b, host],
    start,
    verify,
  } = await independent(2, db);
  const { photo, gear } = await photoGroup(a, b, host, start);
  await Promise.all(
    [a, b].map((send) => act(send, gear, command(1), [201, 409])),
  );
  for (const send of [a, b])
    if (!(await details(send, gear)).participation.status) await op(send, gear);
  await leave(host, photo);
  const before = await details(a, photo);
  check(
    before.remaining === 1 &&
      before.waitlisted === 2 &&
      before.participation.position === 1,
  );
  check((await details(b, photo)).participation.position === 2);
  check(size(db, photo, 'enrollment_notifications') === 2);
  const exiting = await exitCommand(a, gear);
  await act(a, gear, exiting, 200);
  // 直接查数据库，禁止下一次刷新补做应在退出事务里完成的转正。
  check(
    db
      .prepare(
        "SELECT COUNT(*) n FROM enrollments WHERE activity_id=? AND status='enrolled' AND queue_no=1",
      )
      .get(photo).n === 1,
  );
  check(
    (await details(b, photo)).participation.position === 1 &&
      (await details(a, photo)).participation.status === 'enrolled',
  );
  await act(a, gear, exiting, 200);
  for (const send of [a, b]) await details(send, photo);
  const notes = db
    .prepare(
      'SELECT kind,count(*) n FROM enrollment_notifications WHERE activity_id=? GROUP BY kind ORDER BY kind',
    )
    .all(photo);
  check(
    notes.map((row) => row.kind + row.n).join() ===
      'waitlist_promoted1,waitlist_skipped_conflict2',
  );
  check((await details(host, photo)).participation.choice === 'WAITLIST');
  verify();
  console.log('两人跳过，跨场退出后立即转正 1 人，余下顺位 1。通知 2+1。');
});

test('队首撞期顺延，全部撞期后新人直接报名，冲突不可入队', async ({ db }) => {
  for (const both of [true, false]) {
    const {
      members: [a, b, host, newcomer],
      start,
      verify,
    } = await independent(both ? 4 : 6, db);
    const { photo, gear } = await photoGroup(a, b, host, start);
    await op(a, gear);
    if (both) await op(b, gear);
    await leave(host, photo);
    check((await details(a, photo)).participation.position === 1);
    if (both) {
      await op(newcomer, photo);
      await leave(b, gear);
      check((await details(b, photo)).participation.position === 2);
    } else {
      check((await details(b, photo)).participation.status === 'enrolled');
      await leave(a, photo);
      check(
        (
          await act(
            a,
            photo,
            command((await details(a, photo)).rev, 'waitlist'),
            409,
          )
        ).code === 'TIME_CONFLICT',
      );
    }
    verify();
  }
});

test('释放一次影响多场，先开始再按编号，转正后重算正式日程', async ({ db }) => {
  const {
    members: [a, host, other, third],
    start,
    verify,
  } = await independent(8, db);
  const make = (offset) =>
    createEvent(host, { startTime: start + offset, endTime: start + 3600000 });
  const events = await Promise.all([make(6000), make(0), make(0)]);
  for (const [i, send] of [host, other, third].entries()) {
    await op(send, events[i]);
    await op(a, events[i], 'waitlist');
  }
  const gear = await make(0);
  await op(a, gear);
  for (const [i, send] of [host, other, third].entries())
    await leave(send, events[i]);
  await leave(a, gear);
  const expected = events.slice(1).sort()[0];
  for (const id of events) {
    const r = await details(a, id);
    check(
      r.participation.status === (id === expected ? 'enrolled' : 'waitlisted'),
    );
    check(
      size(db, id, 'enrollment_notifications') === (id === expected ? 2 : 1),
    );
  }
  verify();
});

test('报名、通知、回执或活动版本写入报错及静默跳过全部回滚，恢复后原号重试', async ({
  db,
}) => {
  const [a, b] = await people(2);
  const id = await createEvent(a);
  const first = command(1);
  async function faults(cmd, tables) {
    const prior = capture(db, id);
    for (const action of tables)
      for (const fail of ['IGNORE', "ABORT,'fault'"]) {
        db.exec(
          'CREATE TRIGGER fault BEFORE ' +
            action +
            ' BEGIN SELECT RAISE(' +
            fail +
            '); END',
        );
        try {
          await act(a, id, cmd, 503);
          await lookup(a, id, cmd, 404);
          check(isDeepStrictEqual(prior, capture(db, id)));
        } finally {
          db.exec('DROP TRIGGER fault');
        }
      }
  }
  await faults(first, [
    'INSERT ON enrollments',
    'INSERT ON activity_requests',
    'INSERT ON enrollment_results',
  ]);
  await act(a, id, first);
  await op(b, id, 'waitlist');
  const exit = await exitCommand(a, id);
  await faults(exit, [
    'UPDATE ON enrollments',
    'INSERT ON enrollment_notifications',
    'INSERT ON activity_requests',
    'UPDATE ON activities',
  ]);
  await act(a, id, exit, 200);
  check(
    facts(db, id).join() === '2,4,1' &&
      (await details(b, id)).participation.status === 'enrolled',
  );
  console.log('14 次故障 503，查回执 404，原表内容一致。恢复重试成功。');
});
