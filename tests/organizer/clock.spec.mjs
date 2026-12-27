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
  submit,
  edit,
  cancel,
  roster,
  confirm,
} from '../../scripts/organizer-checks.mjs';
import { upload } from '../../scripts/cover-checks.mjs';
import { accountRoute } from '../../functions/_shared/accounts.ts';
import { creationRoute } from '../../functions/_shared/activityCreation.ts';
import { enrollmentRoute } from '../../functions/_shared/enrollmentHttp.ts';
import { organizerRoute } from '../../functions/_shared/organizerHttp.ts';
import { coverRoute } from '../../functions/_shared/activityCover.ts';

const hour = 3600000;
const eventTimes = (startTime) => ({ startTime, endTime: startTime + hour });
const bytes = () =>
  jpeg.encode({ width: 16, height: 16, data: Buffer.alloc(1024, 31) }, 80).data;

// 逐份执行仓库原迁移，仅按顶层语句拆分，保留每个触发器内部的分号。
async function migrate(db, pattern) {
  for (const f of readdirSync('migrations')
    .filter((f) => pattern.test(f))
    .sort()) {
    const sql = readFileSync('migrations/' + f, 'utf8')
      .replaceAll('\r', '')
      .replace(/^--.*$/gm, '');
    const statements = sql
      .trim()
      .split(/;\s*\n(?=(?:ALTER|CREATE|INSERT|DROP) )/);
    await db.batch(statements.map((s) => db.prepare(s)));
  }
}
async function isolated(run, old = false) {
  const worker = new Miniflare({
    workers: [
      {
        config: {
          name: 'organizer-tests',
          compatibilityDate: '2026-04-01',
          env: { DB: { type: 'd1', id: 'organizer-clock' } },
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
    await migrate(db, old ? /^000[1-6]_/ : /^000[1-7]_/);
    await run(db);
  } finally {
    await worker.dispose();
  }
}
// 仅测试进程可注入业务时间。账号、口令、会话时间及所有写入都走真实实现。
async function user(db, clock) {
  const headers = { Origin: local, 'Content-Type': 'application/json' };
  const registered = await accountRoute(
    db,
    new Request(local + '/api/users', {
      method: 'POST',
      headers,
      body: JSON.stringify(sample()),
    }),
    '/api/users',
  );
  check(registered.status === 201);
  headers.Cookie = registered.headers.get('set-cookie').split(';')[0];
  return async (method, path, expected, data, extra) => {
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
    const res =
      (await organizerRoute(db, request, route, clock)) ??
      (await enrollmentRoute(db, request, route, clock)) ??
      (await coverRoute(db, request, route, clock)) ??
      (await creationRoute(db, request, route));
    if (res.status !== expected)
      throw Error('本地时钟 ' + method + ' HTTP ' + res.status);
    check(
      res.headers.get('Cache-Control').includes('private') &&
        res.headers.get('Cache-Control').includes('no-store'),
    );
    return res.json();
  };
}
const people = async (db, clock, n) =>
  Promise.all(Array.from({ length: n }, () => user(db, clock)));
const rows = async (db, sql, ...values) =>
  (
    await db
      .prepare(sql)
      .bind(...values)
      .all()
  ).results;
const queue = (db, id) =>
  rows(
    db,
    'SELECT status,queue_no,created_at,id FROM enrollments WHERE activity_id=? ORDER BY queue_no',
    id,
  );

test('0006 已有数据逐列升级，旧昵称和预览身份可区分，历史报名和原回执仍可核对', async () =>
  isolated(async (db) => {
    const [host, a, b, c] = await people(db, Date.now, 4),
      id = await createEvent(host, { waitlistLimit: 3 });
    const pic = upload(host, id, bytes());
    await pic.put();
    const old = command(1);
    await act(a, id, old);
    await act(b, id, command(2, 'waitlist'));
    await act(c, id, command(3, 'waitlist'));
    await act(a, id, await exitCommand(a, id), 200);
    await db
      .prepare(
        "UPDATE users SET nickname=? WHERE id IN (SELECT account_id FROM enrollments WHERE status='enrolled')",
      )
      .bind('\u1160')
      .run();
    await db
      .prepare(
        "INSERT INTO enrollments(id,activity_id,user_id,status) VALUES('old',?,'demo','withdrawn')",
      )
      .bind(id)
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
    check(before.every((r) => r.length > 0));
    await migrate(db, /^0007_/);
    for (const [i, t] of tables.entries()) {
      const after = await rows(
        db,
        'SELECT ' +
          Object.keys(before[i][0]).join(',') +
          ' FROM ' +
          t +
          ' ORDER BY rowid',
      );
      check(JSON.stringify(before[i]) === JSON.stringify(after));
    }
    const list = await roster(host, id);
    check(
      list.entries.length === 4 &&
        list.entries[0].nickname === '昵称待修改' &&
        list.entries[1].position === 1,
    );
    check(
      list.entries.some(
        (e) => e.nickname === '预览参加者' && e.endedAs === null,
      ),
    );
    await pic.confirm();
    await act(a, id, old, 200);
    await submit(host, id, edit(5, { location: '新馆' }));
    check(
      (
        await rows(
          db,
          "SELECT 1 FROM enrollment_notifications WHERE kind='activity_changed'",
        )
      ).length === 2,
    );
    console.log(
      '升级前后原列一致，按表行数',
      before.map((r) => r.length).join('/'),
    );
  }, true));

test('同毫秒与回拨入队、退队再排，扩容一次递补两个，名单和有效顺位相同', async () =>
  isolated(async (db) => {
    let now = Date.now();
    const [host, a, b, c, d] = await people(db, () => now, 5);
    const id = await createEvent(host, { waitlistLimit: 4 });
    await act(a, id, command(1));
    await act(b, id, command(2, 'waitlist'));
    now -= 86400000;
    await act(c, id, command(3, 'waitlist'));
    await act(d, id, command(4, 'waitlist'));
    await act(b, id, await exitCommand(b, id), 200);
    await act(b, id, command(6, 'waitlist'));
    const records = await queue(db, id);
    check(
      records[1].created_at > records[2].created_at &&
        records[2].created_at === records[3].created_at,
    );
    check(records.map((r) => r.queue_no).join() === ',1,2,3,4');
    const list = await roster(host, id);
    for (const [i, send] of [c, d, b].entries()) {
      const me = (
        await send('GET', 'activities/' + id + '/enrollments/me', 200)
      ).data;
      check(
        list.entries[i + 1].position === i + 1 &&
          list.entries[i + 1].enrollmentId === me.enrollmentId &&
          records[i + 2].id === me.enrollmentId,
      );
    }
    await submit(host, id, edit(7, { capacity: 3 }));
    const after = await queue(db, id);
    check(
      after.map((e) => e.status).join() ===
        'enrolled,withdrawn,enrolled,enrolled,waitlisted',
    );
    check(
      (await roster(host, id)).entries.find(
        (e) => e.enrollmentId === after[4].id,
      ).position === 1,
    );
    console.log('历史序号 1 退队，2、3 转正，4 成为第 1 位。');
  }));

test('扩容和改期逐毫秒核对候补截止，直接查库，清退和通知不靠刷新触发', async () =>
  isolated(async (db) => {
    let now = Date.now();
    const [host, a, b] = await people(db, () => now, 3);
    let i = 0;
    for (const move of [false, true]) {
      for (const ms of [60000, 1, 0, -1, -60000]) {
        const start = Date.now() + ++i * 86400000;
        now = start - 4 * hour;
        const id = await createEvent(
          host,
          eventTimes(move ? start + 2 * hour : start),
        );
        await act(a, id, command(1));
        await act(b, id, command(2, 'waitlist'));
        now = start - hour - ms;
        const op = edit(3, { capacity: 2, ...(move ? eventTimes(start) : {}) });
        await submit(host, id, op);
        const actual = await queue(db, id);
        check(
          actual[0].status === 'enrolled' &&
            actual[1].status === (ms > 0 ? 'enrolled' : 'waitlist_expired'),
        );
        const read = () =>
          rows(
            db,
            'SELECT kind FROM enrollment_notifications WHERE activity_id=? ORDER BY rowid',
            id,
          );
        const notices = await read();
        check(notices.length === (move ? 3 : 1));
        check(
          notices.filter((n) => n.kind === 'activity_changed').length ===
            (move ? 2 : 0),
        );
        check(
          notices.at(-1).kind ===
            (ms > 0 ? 'waitlist_promoted' : 'waitlist_expired_1h'),
        );
        await Promise.all([
          roster(host, id),
          roster(host, id),
          submit(host, id, op),
        ]);
        check((await read()).length === notices.length);
        console.log(
          move ? '改期' : '扩容',
          '距截止毫秒',
          ms,
          actual[1].status,
          '通知数',
          notices.length,
        );
      }
    }
  }));

test('旧截止已到不能靠改晚复活，已开始时仍可看名单和旧回执，禁止上传和管理写入', async () =>
  isolated(async (db) => {
    const start = Date.now() + 86400000;
    let now = start - 2 * hour;
    const [host, a, b] = await people(db, () => now, 3);
    const id = await createEvent(host, eventTimes(start)),
      saved = upload(host, id, bytes());
    await saved.put();
    await act(a, id, command(1));
    await act(b, id, command(2, 'waitlist'));
    now = start - hour;
    const move = edit(3, eventTimes(start + hour));
    await submit(host, id, move);
    check((await queue(db, id))[1].status === 'waitlist_expired');
    check(
      (
        await rows(
          db,
          "SELECT 1 FROM enrollment_notifications WHERE kind='activity_changed'",
        )
      ).length === 1,
    );
    now = start + hour;
    check((await roster(host, id)).entries[0].status === 'enrolled');
    await submit(host, id, move);
    await confirm(host, id, move);
    for (const op of [edit(4, { location: '晚到' }), cancel(4)])
      check((await submit(host, id, op, 409)).code === 'ACTIVITY_STARTED');
    await saved.put();
    await saved.confirm();
    check(
      (await upload(host, id, bytes(), 1).put(409)).code === 'ACTIVITY_STARTED',
    );
  }));

test('读完名单后参加者刚报上另一场，原场版本不变也必须重新检查冲突', async () =>
  isolated(async (db) => {
    let intervene;
    const observed = {
      prepare: (sql) => db.prepare(sql),
      async batch(items) {
        // 只在第一份方案即将提交时插入另一场真实报名，验证保护范围覆盖所有正式日程。
        if (intervene && items.length === 2) {
          const insert = intervene;
          intervene = null;
          await insert();
        }
        return db.batch(items);
      },
    };
    const host = await user(observed, Date.now),
      a = await user(db, Date.now);
    const start = Date.now() + 86400000;
    const id = await createEvent(host, eventTimes(start));
    const other = await createEvent(host, eventTimes(start + 2 * hour));
    await act(a, id, command(1));
    intervene = () => act(a, other, command(1));
    const op = edit(2, eventTimes(start + 2 * hour));
    check((await submit(host, id, op, 409)).code === 'SCHEDULE_CONFLICT');
    const [event] = await rows(
      db,
      'SELECT rev,start_time FROM activities WHERE id=?',
      id,
    );
    check(!intervene && event.rev === 2 && event.start_time === start);
    check((await queue(db, other))[0].status === 'enrolled');
    await confirm(host, id, op, 404);
    check(!(await rows(db, 'SELECT 1 FROM enrollment_notifications')).length);
  }));

test('写入前会话版本已变，管理请求不能继续提交', async () =>
  isolated(async (db) => {
    let revoke = false;
    const observed = {
      prepare: (sql) => db.prepare(sql),
      async batch(batch) {
        if (revoke && batch.length === 2) {
          revoke = false;
          await db
            .prepare('UPDATE users SET auth_version=auth_version+1')
            .run();
        }
        return db.batch(batch);
      },
    };
    const host = await user(observed, Date.now),
      id = await createEvent(host);
    revoke = true;
    await submit(host, id, cancel(1), 401);
    check(
      !revoke && (await rows(db, 'SELECT rev FROM activities'))[0].rev === 1,
    );
    check((await rows(db, 'SELECT 1 FROM activity_requests')).length === 1);
  }));
