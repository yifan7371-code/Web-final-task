import { digest } from '../../functions/_shared/password.ts';
import { onRequest } from '../../functions/api/[[path]].ts';
import { test } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import jpeg from 'jpeg-js';
import { check, local, sample } from '../../scripts/account-checks.mjs';
import {
  act,
  command,
  exitCommand,
  createEvent,
} from '../../scripts/enrollment-checks.mjs';
import {
  edit,
  submit,
  cancel,
  roster,
  confirm,
} from '../../scripts/organizer-checks.mjs';
import { upload } from '../../scripts/cover-checks.mjs';
import { accountRoute } from '../../functions/_shared/accounts.ts';

import { enrollmentRoute } from '../../functions/_shared/enrollmentHttp.ts';
import { organizerRoute } from '../../functions/_shared/organizerHttp.ts';

import { meRoute } from '../../functions/_shared/meHttp.ts';
import { checkinRoute } from '../../functions/_shared/checkinHttp.ts';

const hour = 3600000;
const times = (startTime) => ({ startTime, endTime: startTime + hour });
const rows = async (db, sql, ...values) =>
  (
    await db
      .prepare(sql)
      .bind(...values)
      .all()
  ).results;
const one = async (db, sql, ...values) => (await rows(db, sql, ...values))[0];

async function migrate(db, range) {
  for (const f of readdirSync('migrations')
    .filter((f) => range.test(f))
    .sort()) {
    const sql = readFileSync('migrations/' + f, 'utf8')
      .replaceAll('\r', '')
      .replace(/^--.*$/gm, '');
    // 只在顶层语句处拆分，触发器体内的分号保持原状。
    await db.batch(
      sql
        .trim()
        .split(/;\s*\n(?=(?:ALTER|CREATE|INSERT|DROP) )/)
        .map((s) => db.prepare(s)),
    );
  }
}
async function isolated(run, legacy = false) {
  const worker = new Miniflare({
    workers: [
      {
        config: {
          name: 'light-tests',
          compatibilityDate: '2026-04-01',
          env: { DB: { type: 'd1', id: 'light-clock' } },
          manifest: {
            mainModule: 'main.mjs',
            modules: {
              'main.mjs': { type: 'esm', contents: 'export default{}' },
            },
          },
        },
      },
    ],
  });
  try {
    const db = await worker.getD1Database('DB');
    await migrate(db, legacy ? /^000[1-7]_/ : /^000[1-8]_/);
    let now = Date.now();
    const person = () =>
      user(db, () => (typeof now === 'function' ? now() : now));
    await run(db, person, (value) => {
      now = value;
    });
  } finally {
    await worker.dispose();
  }
}
// 仅进程内注入活动时间，会话时钟仍由 sessions.ts 提供。
async function dispatch(db, request, route, clock) {
  // 只有需要注入业务时间的请求才直接走模块；发布回执、评论和封面走真实入口。
  return route.startsWith('/api/activities/requests/')
    ? await onRequest({ env: { DB: db }, request })
    : ((await meRoute(db, request, route, clock)) ??
        (await checkinRoute(db, request, route, clock)) ??
        (await organizerRoute(db, request, route, clock)) ??
        (await enrollmentRoute(db, request, route, clock)) ??
        (await onRequest({ env: { DB: db }, request })));
}

async function user(db, clock) {
  const headers = { Origin: local, 'Content-Type': 'application/json' };
  const reg = await accountRoute(
    db,
    new Request(local + '/api/users', {
      method: 'POST',
      headers,
      body: JSON.stringify(sample()),
    }),
    '/api/users',
  );
  check(reg.status === 201);
  headers.Cookie = reg.headers.get('set-cookie').split(';')[0];
  const send = async (method, path, expected, data, extra) => {
    const route = '/api/' + path,
      binary = data instanceof Uint8Array;
    const request = new Request(local + route, {
      method,
      headers: {
        ...headers,
        ...extra,
        'Content-Type': binary ? 'image/jpeg' : 'application/json',
      },
      body: binary ? data : data && JSON.stringify(data),
    });
    const res = await dispatch(db, request, route, clock);
    const result = await res.json();
    if (![expected].flat().includes(res.status))
      throw Error(
        'D1 ' + method + ' HTTP ' + res.status + ' ' + (result.code ?? ''),
      );
    check(
      res.headers.get('Cache-Control').includes('no-store') &&
        result.ok === res.ok,
    );
    return { ...result, status: res.status };
  };
  send.uid = (await reg.json()).data.id;
  return send;
}
const get = async (send, path) => (await send('GET', path, 200)).data;
const schedule = async (send) => (await get(send, 'me/schedule')).items;
const notices = (send) => get(send, 'me/notices');
const join = async (send, id, rev, queue = false) =>
  (await act(send, id, command(rev, queue ? 'waitlist' : 'enroll'))).data
    .enrollmentId;
const leave = async (send, id) =>
  act(send, id, await exitCommand(send, id), 200);
const path = (id) => 'activities/' + id + '/checkins';
const generate = async (host, id, status = 200) =>
  (await host('POST', 'activities/' + id + '/checkin-code', status, {})).data
    ?.checkinCode;
const sign = (a, id, code, status = 200) =>
  a('POST', path(id), status, { method: 'code', code });
const point = (host, id, enrollmentId, status = 200) =>
  host('POST', path(id), status, { method: 'manual', enrollmentId });
const undo = (host, id, eid, status = 200) =>
  host('DELETE', path(id) + '/' + eid, status, {});
const stats = (host, id) => get(host, path(id));
const people = (person, n) => Promise.all(Array.from({ length: n }, person));

test('M01 真实 0007 数据升级，保留封面、回执、取消退出历史、通知和候补队列，继续原操作', () =>
  isolated(async (db, person) => {
    const [host, a, b, c] = await people(person, 4);
    const id = await createEvent(host, { waitlistLimit: 3 }, true);
    const bytes = jpeg.encode(
      { width: 16, height: 16, data: Buffer.alloc(1024, 44) },
      80,
    ).data;
    const image = upload(host, id, bytes);
    await image.put();
    const old = command(1);
    await act(a, id, old);
    await join(b, id, 2, true);
    await join(c, id, 3, true);
    await leave(a, id);
    const other = await createEvent(host);
    await join(a, other, 1);
    const cancelled = cancel(2);
    await submit(host, other, cancelled);
    const event = edit(5, { location: '红楼' });
    await submit(host, id, event);
    await db
      .prepare(
        "INSERT INTO enrollments(id,activity_id,user_id,status) VALUES('preview',?,?,'withdrawn')",
      )
      .bind(id, a.uid)
      .run();
    const tables = [
      'users',
      'sessions',
      'activities',
      'activity_covers',
      'enrollments',
      'activity_requests',
      'enrollment_results',
      'enrollment_notifications',
      'enrollment_epoch',
    ];
    const before = await Promise.all(
      tables.map((t) => rows(db, 'SELECT * FROM ' + t + ' ORDER BY rowid')),
    );
    check(before.every((r) => r.length));
    await migrate(db, /^0008_/);
    for (const [i, t] of tables.entries()) {
      const after = await rows(
        db,
        'SELECT ' +
          Object.keys(before[i][0]).join() +
          ' FROM ' +
          t +
          ' ORDER BY rowid',
      );
      check(JSON.stringify(after) === JSON.stringify(before[i]));
    }
    check((await notices(b)).items.every((n) => !n.read && n.readAt === null));
    check(
      (await schedule(a)).length === 2 &&
        (await schedule(a)).some((r) => r.status === 'withdrawn') &&
        (await schedule(a)).some((r) => r.status === 'cancelled_by_activity'),
    );
    check((await schedule(c))[0].position === 1);
    await image.confirm();
    await act(a, id, old, 200);
    await submit(host, id, event);
    await confirm(host, other, cancelled);
    await submit(host, id, edit(6, { capacity: 2 }));
    check(
      (await schedule(c))[0].status === 'enrolled' &&
        (await notices(c)).items.some((n) => n.kind === 'waitlist_promoted'),
    );
    await join(a, id, 7, true);
    await leave(b, id);
    check(
      (await schedule(a)).filter((s) => s.status === 'enrolled').length === 1,
    );
    check((await rows(db, 'PRAGMA foreign_key_check')).length === 0);
  }, true));

test('M04/06 有效顺位、退队重排、撞期跳过保位、解冲突转正、五类通知中的跳过与转正', () =>
  isolated(async (db, person) => {
    const [host, a, b, c] = await people(person, 4);
    const when = times(Date.now() + 3 * 86400000);
    const id = await createEvent(host, { ...when, waitlistLimit: 3 }),
      other = await createEvent(host, when);
    await join(a, id, 1);
    await join(b, id, 2, true);
    await join(c, id, 3, true);
    await leave(b, id);
    const pos = async (send) =>
      (await schedule(send)).find(
        (s) => s.id === id && s.status === 'waitlisted',
      )?.position;
    check((await pos(c)) === 1);
    await join(b, id, 5, true);
    check((await pos(b)) === 2);
    await join(c, other, 1);
    await leave(a, id);
    check(
      (await pos(c)) === 1 &&
        (await schedule(b)).some((s) => s.status === 'enrolled'),
    );
    check((await notices(c)).items[0].kind === 'waitlist_skipped_conflict');
    await leave(b, id);
    await leave(c, other);
    check(
      (await schedule(c)).some(
        (s) => s.id === id && s.status === 'enrolled' && s.position === null,
      ),
    );
    const n = await notices(c);
    check(
      n.unreadCount === 2 &&
        n.items.some((r) => r.kind === 'waitlist_promoted'),
    );
    check(
      (
        await one(
          db,
          'SELECT count(*) n FROM enrollment_notifications WHERE user_id=?',
          c.uid,
        )
      ).n === 2,
    );
  }));

test('M05/06 开场前 61 分、60 分±1ms、59 分并行读只清退一次，改期提前也清退', () =>
  isolated(async (db, person, tick) => {
    const [host, a, b] = await people(person, 3);
    const start = Date.now() + 2 * 86400000;
    const id = await createEvent(host, times(start));
    await join(a, id, 1);
    await join(b, id, 2, true);
    for (const offset of [-60000, -1, 0, 1, 60000]) {
      tick(start - hour + offset);
      const [x, y, n] = await Promise.all([
        schedule(b),
        schedule(b),
        notices(b),
      ]);
      check(
        x[0].status === (offset < 0 ? 'waitlisted' : 'waitlist_expired') &&
          x[0].status === y[0].status,
      );
      check(n.items.length === Number(offset >= 0));
    }
    check((await notices(b)).items[0].kind === 'waitlist_expired_1h');
    check(
      (
        await one(
          db,
          'SELECT count(*) n FROM enrollment_notifications WHERE activity_id=?',
          id,
        )
      ).n === 1,
    );
    const second = await createEvent(host, times(start + 6 * hour));
    await join(a, second, 1);
    await join(b, second, 2, true);
    const change = edit(3, times(start - 60000));
    check(
      (await submit(host, second, change, 409)).code === 'SCHEDULE_CONFLICT',
    );
    await leave(a, id);
    await submit(host, second, change);
    check(
      (await schedule(b)).find((r) => r.id === second).status ===
        'waitlist_expired',
    );
    check(
      (await notices(b)).items.some(
        (r) => r.activityId === second && r.kind === 'waitlist_expired_1h',
      ),
    );
  }));

test('M11 原发布回执优先于所有业务路径，其他账号查不到', () =>
  isolated(async (db, person) => {
    const [host, other] = await people(person, 2);
    for (const requestId of [
      'roster',
      'cancel',
      'cover',
      'enrollments',
      'comments',
      'checkins',
      'checkin-code',
    ]) {
      const id = await createEvent(host, { requestId });
      const receipt = 'activities/requests/' + requestId;
      check((await get(host, receipt)).activityId === id);
      await other('GET', receipt, 404);
    }
  }));
test('M08 关闭、未生成、前导零、并发错码限频、账号与活动隔离、恢复和结束毫秒边界', () =>
  isolated(async (db, person, tick) => {
    const [host, a, b] = await people(person, 3);
    const start = Date.now() + 2 * 86400000;
    const off = await createEvent(host);
    await generate(host, off, 400);
    await host('GET', path(off), 400);
    await sign(a, off, '123456', 400);
    const id = await createEvent(host, { ...times(start), capacity: 2 }, true);
    const eid = await join(a, id, 1);
    await join(b, id, 2);
    await sign(a, id, '012345', 400);
    await point(host, id, eid);
    await undo(host, id, eid);
    await generate(host, id);
    // 测试库固定一次合法前导零，覆盖填码链路；生成器另做确定性单测。
    await db
      .prepare("UPDATE activities SET checkin_code='012345' WHERE id=?")
      .bind(id)
      .run();
    check((await stats(host, id)).checkinCode === '012345');
    const attempts = await Promise.all(
      Array.from({ length: 9 }, () => sign(a, id, '000000', [400, 429])),
    );
    check(attempts.filter((r) => r.code === 'CODE_INCORRECT').length === 5);
    check(attempts.filter((r) => r.code === 'CHECKIN_LIMIT').length === 4);
    await sign(a, id, '012345', 429);
    await sign(b, id, '012345');
    const other = await createEvent(host, times(start + 3 * hour), true);
    await join(a, other, 1);
    await sign(a, other, await generate(host, other));
    const bucket = await digest('checkin:' + a.uid + ':' + id);
    const limit = await one(
      db,
      'SELECT hits,until_ms FROM auth_limits WHERE bucket=?',
      bucket,
    );
    check(
      limit.hits === 5 &&
        limit.until_ms > Date.now() + 290000 &&
        limit.until_ms <= Date.now() + 300000,
    );
    // 仅让隔离库中当前桶过期，不改认证时钟。
    await db
      .prepare('UPDATE auth_limits SET until_ms=0 WHERE bucket=?')
      .bind(bucket)
      .run();
    tick(start + hour - 1);
    await sign(a, id, '012345');
    check((await stats(host, id)).checkedIn === 2);
    for (const delta of [0, 1]) {
      tick(start + hour + delta);
      await generate(host, id, 409);
      await sign(a, id, '012345', 409);
      await point(host, id, eid, 409);
      await undo(host, id, eid, 409);
      const final = await stats(host, id);
      check(final.checkedIn === 2 && final.checkinCode === null);
    }
  }));

test('M09 手动点到与填码并行、首次归属一致、跨场撤销被拒、重新签到与退后重报隔离', () =>
  isolated(async (db, person, tick) => {
    const [host, a, b] = await people(person, 3);
    const id = await createEvent(host, {}, true),
      other = await createEvent(host, {}, true);
    const eid = await join(a, id, 1),
      otherId = await join(b, other, 1);
    const code = await generate(host, id);
    await point(host, id, otherId, 403);
    await undo(host, id, otherId, 403);
    await a('POST', path(id), 400, { method: 'code', code, enrollmentId: eid });
    await host('POST', path(id), 400, {
      method: 'manual',
      enrollmentId: eid,
      operatorId: a.uid,
    });
    await host('POST', 'activities/' + id + '/checkin-code', 400, {
      code: '012345',
    });
    const [x, y] = await Promise.all([point(host, id, eid), sign(a, id, code)]);
    check(
      x.data.checkedInAt === y.data.checkedInAt &&
        x.data.method === y.data.method,
    );
    const saved = await one(
      db,
      'SELECT * FROM activity_checkins WHERE enrollment_id=?',
      eid,
    );
    check(
      saved.operator_id === (x.data.method === 'manual' ? host.uid : a.uid) &&
        saved.checked_in_at === x.data.checkedInAt,
    );
    check((await stats(host, id)).checkedIn === 1);
    await undo(host, id, eid);
    tick(Date.now() + 20000);
    const again = await sign(a, id, code);
    check(
      again.data.checkedInAt > saved.checked_in_at &&
        again.data.method === 'code',
    );
    await leave(a, id);
    check((await stats(host, id)).checkedIn === 0);
    const fresh = await join(a, id, 3);
    const slots = await schedule(a);
    check(
      fresh !== eid &&
        slots.length === 2 &&
        slots.filter((s) => s.status === 'enrolled').length === 1,
    );
    check(slots.find((s) => s.enrollmentId === fresh).checkedInAt === null);
    check(
      slots.find((s) => s.enrollmentId === eid).checkedInAt ===
        again.data.checkedInAt,
    );
    await submit(host, id, edit(4, times(Date.now() + 6 * 86400000)));
    await point(host, id, fresh);
    check(
      (await stats(host, id)).checkedIn === 1 &&
        (await roster(host, id)).entries.length === 2,
    );
  }));

test('M10 并行刷新与旧码、改期与签到、签到与退出或取消，原回执和有效人数一致', () =>
  isolated(async (db, person) => {
    const [host, a, b] = await people(person, 3);
    const start = Date.now() + 2 * 86400000;
    const id = await createEvent(host, times(start), true);
    const eid = await join(a, id, 1);
    const first = await generate(host, id);
    const [fresh, oldResult] = await Promise.all([
      generate(host, id),
      sign(a, id, first, [200, 400]),
    ]);
    check(first !== fresh);
    await sign(a, id, first, 400);
    check(
      (await stats(host, id)).checkedIn === Number(oldResult.status === 200),
    );
    await undo(host, id, eid);
    const move = edit(2, times(start + 2 * hour));
    const [r, arrived] = await Promise.all([
      submit(host, id, move, [200, 409]),
      sign(a, id, fresh),
    ]);
    check(
      arrived.data.enrollmentId === eid &&
        (await stats(host, id)).checkedIn === 1,
    );
    if (r.status === 200) await submit(host, id, move);
    else check(r.code === 'ACTIVE_CHECKINS');
    await confirm(host, id, move, r.status === 200 ? 200 : 404);
    const current = (await schedule(a))[0];
    check(current.startTime === (r.status === 200 ? move.startTime : start));
    const rev = (await roster(host, id)).rev;
    for (const field of ['startTime', 'endTime']) {
      const change = edit(rev, { [field]: current[field] + 1000 });
      check((await submit(host, id, change, 409)).code === 'ACTIVE_CHECKINS');
      await confirm(host, id, change, 404);
    }
    await undo(host, id, eid);
    const exit = await exitCommand(a, id);
    const [out] = await Promise.all([
      sign(a, id, fresh, [200, 403]),
      act(a, id, exit, 200),
    ]);
    const after = await stats(host, id);
    check(after.enrolled === 0 && after.checkedIn === 0);
    check(Boolean((await schedule(a))[0].checkedInAt) === (out.status === 200));
    const another = await createEvent(host, {}, true);
    const replacement = await join(b, another, 1);
    const [marked] = await Promise.all([
      point(host, another, replacement, [200, 409]),
      submit(host, another, cancel(2)),
    ]);
    const closed = await stats(host, another);
    check(
      closed.checkedIn === 0 &&
        closed.enrolled === 0 &&
        closed.status === 'cancelled',
    );
    check(
      Boolean((await schedule(b))[0].checkedInAt) === (marked.status === 200),
    );
    check(!(await rows(db, 'PRAGMA foreign_key_check')).length);
  }));

test('M07/11 评论表故障单独返回 503，公开详情、报名与签到仍可用，接口不泄露签到码', () =>
  isolated(async (db, person) => {
    const [host, a] = await people(person, 2);
    const id = await createEvent(host, {}, true);
    const code = await generate(host, id);
    const comments = 'activities/' + id + '/comments';
    await db.prepare('DROP TABLE activity_comments').run();
    const fail = await a('GET', comments, 503);
    check(
      fail.code === 'SERVICE_UNAVAILABLE' &&
        !fail.error.includes('activity_comments') &&
        !fail.error.includes(code),
    );
    const detail = await onRequest({
      env: { DB: db },
      request: new Request(local + '/api/activities/' + id),
    });
    check(detail.status === 200 && (await detail.json()).data.id === id);
    const eid = await join(a, id, 1);
    const result = await sign(a, id, code);
    check(
      result.data.enrollmentId === eid &&
        (await stats(host, id)).checkedIn === 1,
    );
    check(!JSON.stringify(result.data).includes(JSON.stringify(code)));
  }));

test('R1-fix M05 日程、通知和到场读取跨过截止毫秒时，保持清退快照时间', () =>
  isolated(async (db, person, tick) => {
    const [host, a, b] = await people(person, 3);
    const start = Date.now() + 2 * 86400000;
    const cutoff = start - hour;
    const id = await createEvent(host, times(start), true);
    await join(a, id, 1);
    const eid = await join(b, id, 2, true);
    let calls = 0;
    tick(() => cutoff - 1 + calls++);
    const {
      today,
      items: [item],
    } = await get(b, 'me/schedule');
    console.log(
      'M05 today-cutoff(ms), status, position, clock calls',
      today - cutoff,
      item.status,
      item.position,
      calls,
    );
    check(today === cutoff - 1 && calls === 1);
    check(item.status === 'waitlisted' && item.position === 1);
    calls = 0;
    check((await stats(host, id)).today === cutoff - 1 && calls === 1);
    calls = 0;
    check(!(await notices(b)).items.length && calls === 1);
    tick(cutoff);
    const [at, mailbox, seen] = await Promise.all([
      get(b, 'me/schedule'),
      notices(b),
      stats(host, id),
    ]);
    check(at.today === cutoff && seen.today === cutoff);
    check(
      at.items[0].status === 'waitlist_expired' &&
        at.items[0].position === null,
    );
    check(
      mailbox.unreadCount === 1 &&
        mailbox.items[0].kind === 'waitlist_expired_1h' &&
        mailbox.items[0].createdAt === cutoff,
    );
    tick(cutoff + 1);
    await Promise.all([schedule(b), notices(b), stats(host, id)]);
    check(
      (
        await one(
          db,
          'SELECT count(*) n FROM enrollment_notifications WHERE enrollment_id=?',
          eid,
        )
      ).n === 1,
    );
  }));

async function injectedFailure(db, host, id, cmd, marker) {
  await db
    .prepare(
      "CREATE TRIGGER injected_fault BEFORE UPDATE ON activities BEGIN SELECT RAISE(ABORT,'" +
        marker +
        "'); END",
    )
    .run();
  const result = await submit(host, id, cmd, [409, 503]);
  console.log(
    'M10 injected',
    cmd.location ? 'location' : 'time',
    result.status,
    result.code,
  );
  check(
    result.status === 503 &&
      result.code === 'MANAGEMENT_UNAVAILABLE' &&
      !result.error.includes(marker),
  );
  await confirm(host, id, cmd, 404);
  await db.prepare('DROP TRIGGER injected_fault').run();
}

test('R1-fix M10 无关存储故障含相似约束名仍返回 503，失败回滚且原号可重试', () =>
  isolated(async (db, person) => {
    const [host, a] = await people(person, 2);
    const start = Date.now() + 2 * 86400000;
    const id = await createEvent(host, times(start), true);
    const eid = await join(a, id, 1);
    const before = (await schedule(a))[0];
    const location = edit(2, { location: '东区新馆' });
    const move = edit(2, times(start + hour));
    const marker = 'active_checkin_blocks_reschedule';
    await injectedFailure(
      db,
      host,
      id,
      location,
      'unrelated_' + marker + '_failed',
    );
    await injectedFailure(db, host, id, move, marker + '_failed');
    await injectedFailure(db, host, id, location, marker);
    check(
      (await stats(host, id)).checkedIn === 0 &&
        (await roster(host, id)).rev === 2,
    );
    check(
      JSON.stringify((await schedule(a))[0]) === JSON.stringify(before) &&
        !(await notices(a)).items.length,
    );
    await point(host, id, eid);
    const blocked = await submit(host, id, move, 409);
    check(blocked.code === 'ACTIVE_CHECKINS');
    await confirm(host, id, move, 404);
    await submit(host, id, location);
    await submit(host, id, location);
    check(
      (await confirm(host, id, location)).data.rev === 3 &&
        (await notices(a)).items.length === 1,
    );
  }));

// 在甲取到业务时间后立即启动乙。甲若还要访问 D1，必等乙提交后才恢复。
// 同批读取则甲已有之前的数据，允许返回那一份完整快照。
async function overlap(db) {
  let startSecond,
    pending,
    now = Date.now();
  const observed = {
    prepare: (sql) => db.prepare(sql),
    async batch(items) {
      if (pending) await pending;
      return db.batch(items);
    },
  };
  const first = await user(observed, () => {
    const stamp = now;
    if (startSecond) {
      const run = startSecond;
      startSecond = null;
      now++;
      pending = run();
    }
    return stamp;
  });
  return {
    first,
    async race(at, read, write) {
      now = at - 1;
      startSecond = write;
      const earlier = await read();
      check(!startSecond && !!pending);
      return [earlier, await pending];
    },
  };
}

test('R1-pair M05 甲读日程途中乙完成截止清退，允许两种完整快照，禁止混合', () =>
  isolated(async (db, person, tick) => {
    const [host, a] = await people(person, 2);
    const { first: b, race } = await overlap(db);
    const start = Date.now() + 2 * 86400000;
    const cutoff = start - hour;
    const id = await createEvent(host, times(start), true);
    await join(a, id, 1);
    const eid = await join(b, id, 2, true);
    tick(cutoff);
    const [first, second] = await race(
      cutoff,
      () => get(b, 'me/schedule'),
      () => get(a, 'me/schedule'),
    );
    const item = first.items[0];
    console.log(
      'M05 pair schedule',
      first.today - cutoff,
      item.status,
      item.position,
      second.today - cutoff,
    );
    check(second.today === cutoff && item.enrollmentId === eid);
    const before =
      first.today === cutoff - 1 &&
      item.status === 'waitlisted' &&
      item.position === 1;
    const after =
      first.today === cutoff &&
      item.status === 'waitlist_expired' &&
      item.position === null;
    check(before || after);
    const next = await get(b, 'me/schedule');
    check(next.today === cutoff && next.items[0].status === 'waitlist_expired');
    check(
      (
        await one(
          db,
          "SELECT count(*) n FROM enrollment_notifications WHERE enrollment_id=? AND kind='waitlist_expired_1h' AND created_at=?",
          eid,
          cutoff,
        )
      ).n === 1,
    );
  }));

test('R1-pair M05 甲读到场时乙自行填码，不能让到场时间晚于响应时钟', () =>
  isolated(async (db, person, tick) => {
    const { first: host, race } = await overlap(db);
    const a = await person();
    const id = await createEvent(host, {}, true);
    const eid = await join(a, id, 1);
    const code = await generate(host, id);
    const at = Date.now() + 5000;
    tick(at);
    const [seen, saved] = await race(
      at,
      () => stats(host, id),
      () => sign(a, id, code),
    );
    console.log(
      'M05 pair checkins',
      seen.today - at,
      seen.checkedIn,
      saved.data.checkedInAt - at,
    );
    check(saved.data.checkedInAt === at && saved.data.enrollmentId === eid);
    const before =
      seen.today === at - 1 && seen.checkedIn === 0 && !seen.items.length;
    const after =
      seen.today === at &&
      seen.checkedIn === 1 &&
      seen.items[0].checkedInAt === at;
    check(before || after);
    const next = await stats(host, id);
    check(
      next.today === at &&
        next.checkedIn === 1 &&
        next.items[0].enrollmentId === eid,
    );
  }));
