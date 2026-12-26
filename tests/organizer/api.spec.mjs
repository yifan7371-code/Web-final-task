import { test } from '../nickname/fixtures.mjs';
import { local, check, device } from '../../scripts/account-checks.mjs';
import {
  reviewOrganizer,
  edit,
  cancel,
  submit,
  roster,
  confirm,
} from '../../scripts/organizer-checks.mjs';

import jpeg from 'jpeg-js';
import { member, mine } from '../../scripts/creation-checks.mjs';
import {
  createEvent,
  act,
  command,
  details,
  exitCommand,
  lookup,
} from '../../scripts/enrollment-checks.mjs';
import { upload, publicBytes } from '../../scripts/cover-checks.mjs';

const users = async (n) =>
  Promise.all(Array.from({ length: n }, () => member(local)));
const image = () =>
  jpeg.encode({ width: 16, height: 16, data: Buffer.alloc(1024, 31) }, 80).data;
const n = (db, sql, ...args) =>
  db.prepare('SELECT count(*) n FROM ' + sql).get(...args).n;
const row = (db, id) =>
  db.prepare('SELECT * FROM activities WHERE id=?').get(id);
const status = (db, id) =>
  db.prepare('SELECT status FROM enrollments WHERE id=?').get(id).status;
const notices = (db, id, kind) =>
  db
    .prepare(
      'SELECT * FROM enrollment_notifications WHERE activity_id=? AND kind=? ORDER BY rowid',
    )
    .all(id, kind);
const tables = [
  'activities',
  'activity_requests',
  'activity_covers',
  'enrollments',
  'enrollment_notifications',
  'enrollment_results',
  'enrollment_epoch',
];
// 只在进程内比较完整业务记录，不把身份、名单或回执写到测试报告。
const snapshot = (db) =>
  JSON.stringify(
    tables.map((t) =>
      db.prepare('SELECT * FROM ' + t + ' ORDER BY rowid').all(),
    ),
  );
const join = async (send, id, rev, wait = false) =>
  (await act(send, id, command(rev, wait ? 'waitlist' : 'enroll'))).data
    .enrollmentId;
const leave = async (send, id) =>
  act(send, id, await exitCommand(send, id), 200);
const schedule = (startTime) => ({ startTime, endTime: startTime + 3600000 });
const future = () => Date.now() + 5 * 86400000;

test('两类虚构活动只在本机跑授权脚本的业务步骤，直接核对通知和回执', async ({
  db,
}) => {
  const count = (kind) =>
    db
      .prepare('SELECT count(*) n FROM enrollment_notifications WHERE kind=?')
      .get(kind).n;
  const initial = [
    'activity_changed',
    'activity_cancelled',
    'waitlist_promoted',
  ].map(count);
  const before = n(
    db,
    "activity_requests WHERE operation IN ('edit','cancel')",
  );
  await reviewOrganizer(local);
  check(
    count('activity_changed') - initial[0] === 8 &&
      count('activity_cancelled') - initial[1] === 4 &&
      count('waitlist_promoted') - initial[2] === 2,
  );
  check(
    db
      .prepare(
        "SELECT count(*) n FROM activity_requests WHERE operation IN ('edit','cancel')",
      )
      .get().n -
      before ===
      6,
  );
});

test('发起人与普通参加者隔离，旧无主活动、伪造身份和失效会话不能访问管理数据', async ({
  db,
}) => {
  const [host, other, user] = await users(3),
    guest = device(local);
  const id = await createEvent(host),
    alt = await createEvent(other);
  await join(user, id, 1);
  const change = edit(2, { location: '东门' }),
    stop = cancel(2);
  const before = snapshot(db);
  for (const [who, target, code] of [
    [guest, id, 401],
    [other, id, 403],
    [user, id, 403],
    [host, alt, 403],
    [host, 'pickup-basketball', 403],
  ]) {
    await roster(who, target, code);
    await submit(who, target, change, code);
    await submit(who, target, stop, code);
  }
  for (const headers of [
    { 'X-User-Id': 'fake' },
    { 'X-Organizer-Id': 'fake' },
  ]) {
    await host('GET', 'activities/' + id + '/roster', 400, undefined, headers);
    await submit(host, id, change, 400, headers);
    await submit(host, id, stop, 400, headers);
  }
  await host('GET', 'activities/' + id + '/roster?owner=fake', 400);
  for (const cmd of [change, stop]) {
    await submit(host, id, cmd, 403, { Origin: 'https://example.invalid' });
    for (const extra of [
      { organizerId: 'fake' },
      { userId: 'fake' },
      { checkInEnabled: true },
      { createdAt: 4 },
      { now: 1 },
      { rev: 3 },
    ])
      await submit(host, id, { ...cmd, ...extra }, 400);
  }
  const info = await details(guest, id);
  check(
    !/nickname|requestId|enrollmentId|userId|organizerId|entries|cancelReason|accountId|password|session|checkInCode/i.test(
      JSON.stringify(info),
    ),
  );
  check((await roster(host, id)).entries.length === 1);
  db.prepare('UPDATE sessions SET expires_at=1 WHERE user_id=?').run(
    row(db, id).organizer_id,
  );
  await roster(host, id, 401);
  await submit(host, id, change, 401);
  await submit(host, id, stop, 401);
  check(snapshot(db) === before);
});

test('限制名额按有效人数计算，改期逐人核对，首尾相接允许，发布信息仍固定', async ({
  db,
}) => {
  const [host, a, b, c, d] = await users(5),
    start = future();
  const id = await createEvent(
    host,
    { ...schedule(start), capacity: 2, waitlistLimit: 3 },
    true,
  );
  const other = await createEvent(host, schedule(start + 7200000));
  await join(a, id, 1);
  await join(b, id, 2);
  await join(c, id, 3, true);
  await join(d, id, 4, true);
  await join(b, other, 1);
  const original = row(db, id),
    before = snapshot(db);
  for (const fields of [
    { category: 'bad' },
    { title: '\u3164' },
    { description: '\u2800' },
    { location: '\u115f' },
    { waitlistLimit: 6 },
    { waitlistLimit: 0 },
    { capacity: 0 },
    { capacity: 1.5 },
    { startTime: 1 },
    { endTime: start },
    {},
  ])
    await submit(host, id, edit(5, fields), 400);
  for (const bad of [
    cancel(5, '\u3164'),
    { ...cancel(5), confirmed: false },
    { ...cancel(5), confirmed: 1 },
  ])
    await submit(host, id, bad, 400);
  for (const [fields, why] of [
    [{ capacity: 1 }, 'CAPACITY_TOO_LOW'],
    [{ waitlistLimit: 1 }, 'WAITLIST_TOO_LOW'],
    [schedule(start + 3600001), 'SCHEDULE_CONFLICT'],
  ]) {
    const op = edit(5, { location: '不应写入', ...fields });
    check((await submit(host, id, op, 409)).code === why);
    await confirm(host, id, op, 404);
  }
  check(snapshot(db) === before);
  const adj = edit(5, {
    ...schedule(start + 3600000),
    title: ' 更改标题 ',
    description: '新说明',
    category: 'sports',
    location: '新地点',
    capacity: 2,
    waitlistLimit: 2,
  });
  await submit(host, id, adj);
  const saved = row(db, id);
  check(
    saved.end_time === row(db, other).start_time &&
      saved.rev === 6 &&
      saved.title === '更改标题' &&
      saved.description === '新说明',
  );
  for (const key of [
    'check_in_enabled',
    'organizer_id',
    'created_at',
    'create_request_id',
    'create_hash',
  ])
    check(saved[key] === original[key]);
  const list = await roster(host, id);
  check(
    new Set(list.entries.map((e) => e.nickname)).size === 1 &&
      new Set(list.entries.map((e) => e.enrollmentId)).size === 4,
  );
  check(list.entries.map((e) => e.position).join() === ',,1,2');
  for (const [send, pos] of [
    [c, 1],
    [d, 2],
  ])
    check((await details(send, id)).participation.position === pos);
});

test('两次换地点、同时改期和换地点各通知一次，原样保存和封面不通知，退队者不误收', async ({
  db,
}) => {
  const [host, a, b, c] = await users(4),
    start = future();
  const id = await createEvent(host, { ...schedule(start), waitlistLimit: 2 });
  const active = await join(a, id, 1),
    gone = await join(b, id, 2, true),
    waiting = await join(c, id, 3, true);
  await leave(b, id);
  const covers = upload(host, id, image());
  await covers.put();
  check(row(db, id).rev === 5 && !notices(db, id, 'activity_changed').length);
  const orig = row(db, id);
  const moves = [
    edit(5, { location: '甲' }),
    edit(6, { location: '乙' }),
    edit(7, { location: '乙' }),
    edit(8, { ...schedule(start + 7200000), location: '丙' }),
  ];
  for (const cmd of moves) {
    await submit(host, id, cmd);
    await submit(host, id, cmd);
  }
  const changed = notices(db, id, 'activity_changed');
  check(changed.length === 6);
  for (const key of [active, waiting]) {
    const rows = changed.filter((r) => r.enrollment_id === key);
    check(
      rows.map((r) => r.event_key).join() ===
        [moves[0], moves[1], moves[3]].map((o) => o.requestId).join(),
    );
    check(
      rows.map((r) => JSON.parse(r.before_event).location).join() ===
        [orig.location, '甲', '乙'].join(),
    );
    check(
      rows.map((r) => JSON.parse(r.after_event).location).join() === '甲,乙,丙',
    );
    check(
      JSON.parse(rows[2].before_event).startTime === start &&
        JSON.parse(rows[2].after_event).endTime === start + 10800000,
    );
    check(
      rows.every(
        (r) =>
          r.user_id ===
          db.prepare('SELECT account_id FROM enrollments WHERE id=?').get(key)
            .account_id,
      ),
    );
  }
  const stop = cancel(9);
  await Promise.all([submit(host, id, stop), submit(host, id, stop)]);
  await submit(host, id, moves[0]);
  await submit(host, id, edit(5, { location: '旧' }), 409);
  const stopped = notices(db, id, 'activity_cancelled');
  check(
    stopped.length === 2 &&
      stopped.every(
        (r) =>
          [active, waiting].includes(r.enrollment_id) &&
          r.message.includes(stop.reason),
      ),
  );
  check(
    status(db, gone) === 'withdrawn' &&
      row(db, id).cancel_reason === stop.reason &&
      !!row(db, id).cancelled_at,
  );
  const after = await roster(host, id);
  check(
    after.rev === 10 &&
      after.entries.find((e) => e.enrollmentId === waiting).endedAs ===
        'waitlisted',
  );
  await submit(host, id, edit(10, { title: '旧' }), 409);
  await submit(host, id, cancel(10), 409);
  await act(b, id, command(10), 409);
  await act(b, id, command(10, 'waitlist'), 409);
  check(
    (await upload(host, id, image(), 1).put(409)).code === 'ACTIVITY_CANCELLED',
  );
  await covers.confirm();
  await covers.put();
  await publicBytes(local, id, 1, image());
  check(
    (await host('GET', mine, 200)).data.some(
      (a) => a.id === id && a.status === 'cancelled',
    ),
  );
  check(
    row(db, id).rev === 10 && notices(db, id, 'activity_changed').length === 6,
  );
  console.log(
    '2 名有效参加者各 3 次变更、1 次取消，已退队者 0 条。旧图仍可核对。',
  );
});

test('改期或取消后，未读详情就已跨场补位，同时空出的撞期场次只补一个', async ({
  db,
}) => {
  const [host, a, b, c] = await users(4);
  for (const cancelIt of [true, false]) {
    const start = future() + (cancelIt ? 0 : 86400000);
    const x = await createEvent(host, schedule(start)),
      y = await createEvent(host, schedule(start + 1000)),
      z = await createEvent(host, schedule(start));
    await join(b, x, 1);
    await join(c, y, 1);
    const xId = await join(a, x, 2, true),
      yId = await join(a, y, 2, true);
    await join(a, z, 1);
    await leave(b, x);
    await leave(c, y);
    check(status(db, xId) === 'waitlisted' && status(db, yId) === 'waitlisted');
    // 不读任何接口，直接检查同一次管理提交有没有释放时段并更新两个队列。
    await submit(
      host,
      z,
      cancelIt ? cancel(2) : edit(2, schedule(start + 7200000)),
    );
    check(status(db, xId) === 'enrolled' && status(db, yId) === 'waitlisted');
    check(row(db, x).rev === 5 && row(db, y).rev === 4);
    check(
      notices(db, x, 'waitlist_promoted').length === 1 &&
        notices(db, y, 'waitlist_skipped_conflict').length === 1,
    );
  }
});

test('同次改期扩容遇到队首撞期，保留顺位、跳过和递补通知各自去重', async ({
  db,
}) => {
  const [host, a, b, c] = await users(4),
    start = future();
  const id = await createEvent(host, { ...schedule(start), waitlistLimit: 2 }),
    other = await createEvent(host, schedule(start + 7200000));
  await join(a, id, 1);
  const skip = await join(b, id, 2, true),
    next = await join(c, id, 3, true);
  await join(b, other, 1);
  const change = edit(4, { ...schedule(start + 7200000), capacity: 2 });
  await submit(host, id, change);
  check(status(db, skip) === 'waitlisted' && status(db, next) === 'enrolled');
  check(
    notices(db, id, 'activity_changed').length === 3 &&
      notices(db, id, 'waitlist_promoted').length === 1 &&
      notices(db, id, 'waitlist_skipped_conflict').length === 1,
  );
  check((await details(b, id)).participation.position === 1);
  await submit(host, other, cancel(2));
  check(status(db, skip) === 'waitlisted');
  await submit(host, id, edit(5, { capacity: 3 }));
  check(status(db, skip) === 'enrolled');
});

test('发布编号与管理路径重名时仍能按原号查到创建回执', async () => {
  const host = await member(local);
  const other = await member(local),
    guest = device(local);
  let valid = 0;
  for (const requestId of ['roster', 'cancel', 'enrollments', 'cover']) {
    const id = await createEvent(host, { requestId });
    await other('GET', 'activities/requests/' + requestId, 404);
    await guest('GET', 'activities/requests/' + requestId, 401);
    const result = await host(
      'GET',
      'activities/requests/' + requestId,
      [200, 404, 405],
    );
    console.log('发布回执与管理路径重名', requestId, result.status);
    if (
      result.status === 200 &&
      result.data.activityId === id &&
      result.data.operation === 'create'
    )
      valid++;
  }
  check(valid === 4);
});

test('原号绑定账号、活动、内容与操作，乱序重放不覆盖新内容', async ({ db }) => {
  const [host, other] = await users(2);
  const id = await createEvent(host),
    alt = await createEvent(host),
    third = await createEvent(other);
  const cmd = edit(1, { location: ' 北门 ' });
  await Promise.all([
    submit(host, id, cmd),
    submit(host, id, { ...cmd, location: '北门' }),
  ]);
  const before = snapshot(db);
  for (const [send, target, op] of [
    [host, id, { ...cmd, location: '南门' }],
    [host, alt, cmd],
    [other, third, cmd],
    [host, id, { ...cancel(2), requestId: cmd.requestId }],
  ]) {
    check((await submit(send, target, op, 409)).code === 'REQUEST_CONFLICT');
  }
  await confirm(other, id, cmd, 404);
  await confirm(host, alt, cmd, 404);
  await lookup(host, id, cmd, 404);
  await submit(
    host,
    id,
    { ...edit(2, { title: '新' }), requestId: row(db, id).create_request_id },
    409,
  );
  check(snapshot(db) === before);
  await submit(host, id, edit(2, { location: '新场地' }));
  await submit(host, id, cmd);
  check(
    (await confirm(host, id, cmd)).data.rev === 2 &&
      row(db, id).location === '新场地' &&
      row(db, id).rev === 3,
  );
});

test('同版编辑、报名、退出和取消竞争，只有胜方能保存对应名单、通知与回执', async ({
  db,
}) => {
  const [host, a, b] = await users(3);
  for (const [i, mode] of [
    'edit',
    'join',
    'cancel-join',
    'cancel-leave',
    'edit-cancel',
  ].entries()) {
    const id = await createEvent(host, {
      capacity: 2,
      ...schedule(future() + i * 86400000),
    });
    await join(a, id, 1);
    const left = mode.startsWith('cancel')
      ? cancel(2)
      : edit(2, { location: '新甲' });
    const right = {
      edit: edit(2, { location: '新乙' }),
      join: command(2),
      'cancel-join': command(2),
      'cancel-leave': await exitCommand(a, id),
      'edit-cancel': cancel(2),
    }[mode];
    const [x, y] = await Promise.all([
      submit(host, id, left, [200, 409]),
      ['edit', 'cancel'].includes(right.operation)
        ? submit(host, id, right, [200, 409])
        : act(mode === 'cancel-leave' ? a : b, id, right, [200, 201, 409]),
    ]);
    check((x.status === 409) !== (y.status === 409));
    const win = x.status === 409 ? right : left;
    const event = row(db, id);
    check(
      event.rev === 3 &&
        (event.status === 'cancelled') === (win.operation === 'cancel'),
    );
    const results = db
      .prepare(
        'SELECT request_id,operation FROM activity_requests WHERE activity_id=? AND result_rev=3',
      )
      .all(id);
    check(
      results.length === 1 &&
        results[0].request_id === win.requestId &&
        results[0].operation === win.operation,
    );
    const total = { edit: 1, cancel: 0, enroll: 2, withdraw: 0 }[win.operation];
    check(
      n(db, "enrollments WHERE activity_id=? AND status='enrolled'", id) ===
        total,
    );
    check(
      notices(db, id, 'activity_changed').length ===
        Number(win.operation === 'edit'),
    );
    check(
      notices(db, id, 'activity_cancelled').length ===
        Number(win.operation === 'cancel'),
    );
    const list = await roster(host, id);
    check(
      list.rev === 3 &&
        list.entries.filter((e) => e.status === 'enrolled').length === total,
    );
    console.log(mode, x.status, y.status, '有效人数', total);
  }
});

test('取消与换图同时发生，仅在取消前可保存封面，回执与图片一致', async ({
  db,
}) => {
  const [host] = await users(1),
    id = await createEvent(host);
  const bytes = image(),
    task = upload(host, id, bytes);
  const [, put] = await Promise.all([
    submit(host, id, cancel(1)),
    task.put([200, 409]),
  ]);
  const saved = put.status === 200;
  await task.confirm(saved ? 200 : 404);
  await task.put(saved ? 200 : 409);
  const version = saved ? 1 : 0;
  await upload(host, id, bytes, version).put(409);
  check(n(db, 'activity_covers WHERE activity_id=?', id) === version);
  check(row(db, id).rev === 2 && row(db, id).status === 'cancelled');
  await publicBytes(local, id, 1, saved ? bytes : null);
});

test('真实 D1 故障与静默跳过都整笔回滚，恢复后原号可用', async ({ db }) => {
  const [host, a, b] = await users(3);
  const failures = [
    [
      "INSERT ON enrollment_notifications WHEN NEW.kind='activity_changed'",
      'edit',
    ],
    [
      "INSERT ON enrollment_notifications WHEN NEW.kind='waitlist_promoted'",
      'edit',
    ],
    [
      "INSERT ON enrollment_notifications WHEN NEW.kind='activity_cancelled'",
      'cancel',
    ],
    ['UPDATE OF location ON activities', 'edit'],
    ['UPDATE OF status ON enrollments', 'edit'],
    ['UPDATE OF ended_as ON enrollments', 'cancel'],
    ['UPDATE OF rev ON activities', 'edit'],
    ['INSERT ON activity_requests', 'edit'],
    ['INSERT ON enrollment_results', 'cancel'],
    ['UPDATE OF last_commit ON enrollment_epoch', 'cancel'],
  ];
  let i = 0;
  for (const [step, op] of failures) {
    const id = await createEvent(host, schedule(future() + i++ * 7200000));
    await join(a, id, 1);
    await join(b, id, 2, true);
    const command =
      op === 'cancel'
        ? cancel(3)
        : edit(3, { location: '新的位置', capacity: 2 });
    const before = snapshot(db);
    for (const fault of ["ABORT,'test'", 'IGNORE']) {
      // 只在临时库注入，下一个正常请求须能沿用原号。比较包含跨表回执及全局版本。
      db.exec(
        'CREATE TRIGGER fail_step BEFORE ' +
          step +
          ' BEGIN SELECT RAISE(' +
          fault +
          '); END',
      );
      try {
        await submit(host, id, command, 503);
      } finally {
        db.exec('DROP TRIGGER fail_step');
      }
      check(snapshot(db) === before);
      await confirm(host, id, command, 404);
    }
    await submit(host, id, command);
    await submit(host, id, command);
    check(
      row(db, id).rev === 4 &&
        n(db, 'activity_requests WHERE request_id=?', command.requestId) === 1,
    );
  }
  console.log(
    '故障位置',
    failures.length,
    '各测报错与忽略，原表不变，原号均可重试',
  );
});
