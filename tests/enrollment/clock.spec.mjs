import { test } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Miniflare } from 'miniflare';
import { randomUUID } from 'node:crypto';
import { check, local, sample } from '../../scripts/account-checks.mjs';
import { act, command, exitCommand } from '../../scripts/enrollment-checks.mjs';
import { accountRoute } from '../../functions/_shared/accounts.ts';
import { enrollmentRoute } from '../../functions/_shared/enrollmentHttp.ts';
import { withCurrentState } from '../../functions/_shared/enrollmentStore.ts';
import { currentSession } from '../../functions/_shared/sessions.ts';
import { toPublic } from '../../functions/_shared/activities.ts';

// SQLite 解析含分号的完整迁移，再把同一组表、索引、视图和触发器装入独立 Miniflare D1。
// 只从测试进程传入函数依赖，不添加调时路由、请求头或部署变量。
async function setup(db, old = false) {
  const schema = new DatabaseSync(':memory:');
  try {
    for (const f of readdirSync('migrations')
      .filter((x) => /^000[1-6]_/.test(x) && !(old && x.startsWith('0006')))
      .sort())
      schema.exec(readFileSync('migrations/' + f, 'utf8'));
    const sql = schema
      .prepare(
        "SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid",
      )
      .all();
    await db.batch(sql.map((row) => db.prepare(row.sql)));
    if (old) return;
    await db.prepare('INSERT INTO enrollment_epoch VALUES(1,0,NULL)').run();
  } finally {
    schema.close();
  }
}
async function clockMember(db, clock) {
  const headers = { Origin: local, 'Content-Type': 'application/json' };
  const req = new Request(local + '/api/users', {
    headers,
    method: 'POST',
    body: JSON.stringify(sample()),
  });
  const result = await accountRoute(db, req, '/api/users');
  check(result.status === 201);
  headers.Cookie = result.headers.get('Set-Cookie').split(';')[0];
  return async (method, path, expected, data) => {
    if (method === 'position') {
      const viewer = await currentSession(db, new Request(local, { headers }));
      const response = await withCurrentState(
        db,
        viewer,
        null,
        (state) =>
          Response.json(
            toPublic(
              state,
              state.activities.find((a) => a.id === path),
              viewer.account.id,
            ),
          ),
        clock,
      );
      return (await response.json()).participation.position;
    }
    const route = '/api/' + path;
    const request = new Request(local + route, {
      headers,
      method,
      body: data ? JSON.stringify(data) : undefined,
    });
    const res = await enrollmentRoute(db, request, route, clock);
    if (res.status !== expected)
      throw new Error('时钟用例 ' + method + ' HTTP ' + res.status);
    return res.json();
  };
}
async function event(db, start) {
  const id = randomUUID();
  await db
    .prepare(
      `INSERT INTO activities(id,title,category,description,location,start_time,end_time,capacity,waitlist_limit)
 VALUES(?,'测试','sports','约球','球场',?,?,1,4)`,
    )
    .bind(id, start, start + 100000)
    .run();
  return id;
}
async function open(db, id, clock) {
  const res = await withCurrentState(
    db,
    null,
    null,
    (state) =>
      Response.json(
        toPublic(
          state,
          state.activities.find((a) => a.id === id),
          null,
        ),
      ),
    clock,
  );
  return res.json();
}
async function cutoff(db, delta) {
  const start = Date.now() + 12 * 86400000;
  let now = start - 7200000;
  const clock = () => now;
  const [a, b, c] = await Promise.all(
    [0, 1, 2].map(() => clockMember(db, clock)),
  );
  const id = await event(db, start);
  await act(a, id, command(1));
  await act(b, id, command(2, 'waitlist'));
  now = start - delta;
  const eligible = delta > 3600000;
  // 先并发读取，再核对正式记录、到期清退次数和连续读取的幂等性。
  const views = await Promise.all([0, 1, 2].map(() => open(db, id, clock)));
  check(
    views.every(
      (v) =>
        v.enrolled === 1 &&
        v.waitlisted === Number(eligible) &&
        v.participation.waitlistOpen === eligible,
    ),
  );
  const view = await open(db, id, clock);
  const before = await db
    .prepare(
      'SELECT COUNT(*) n FROM enrollment_notifications WHERE activity_id=?',
    )
    .bind(id)
    .first();
  check(before.n === Number(!eligible));
  await act(c, id, command(view.rev, 'waitlist'), eligible ? 201 : 409);
  await act(a, id, await exitCommand(a, id), 200);
  const final = await open(db, id, clock);
  const notes = await db
    .prepare('SELECT kind FROM enrollment_notifications WHERE activity_id=?')
    .bind(id)
    .all();
  check(
    notes.results.length === 1 &&
      notes.results[0].kind ===
        (eligible ? 'waitlist_promoted' : 'waitlist_expired_1h'),
  );
  if (eligible) {
    check(final.enrolled === 1 && final.waitlisted === 1);
    check((await exitCommand(b, id)).expectedRev === final.rev);
    check(
      (await b('GET', 'activities/' + id + '/enrollments/me', 200)).data
        .status === 'enrolled',
    );
  } else {
    check(final.enrolled === 0 && final.waitlisted === 0);
    await act(b, id, command(final.rev));
    check((await open(db, id, clock)).enrolled === 1);
  }
  console.log(
    '距开场毫秒、候补开放、通知数、操作',
    delta,
    eligible,
    notes.results.length,
    notes.results[0].kind,
  );
}
test('真实隔离 D1 的 61、60、59 分钟及截止前后 1ms，业务时间越过七天不改变会话期限', async () => {
  const worker = isolated();
  try {
    const db = await worker.getD1Database('DB');
    await setup(db);
    for (const delta of [3660000, 3600001, 3600000, 3599999, 3540000])
      await cutoff(db, delta);
  } finally {
    await worker.dispose();
  }
});

test('同毫秒、回拨、连续退出重排按历史号，实际递补与本人顺位一致', async () => {
  const worker = isolated();
  try {
    const db = await worker.getD1Database('DB');
    await setup(db);
    const start = Date.now() + 86400000;
    let now = start - 7200000;
    const clock = () => now;
    const [a, b, c, d] = await Promise.all(
      [0, 1, 2, 3].map(() => clockMember(db, clock)),
    );
    const id = await event(db, start);
    const mine = async (send) =>
      (await send('GET', 'activities/' + id + '/enrollments/me', 200)).data;
    await act(a, id, command(1));
    await act(b, id, command(2, 'waitlist'));
    now -= 86400000;
    await act(c, id, command(3, 'waitlist'));
    await act(d, id, command(4, 'waitlist'));
    const order = async () =>
      (
        await db
          .prepare(
            'SELECT id,queue_no,created_at FROM enrollments WHERE activity_id=? AND queue_no IS NOT NULL ORDER BY queue_no',
          )
          .bind(id)
          .all()
      ).results;
    const originals = await order();
    check(
      originals[0].created_at > originals[1].created_at &&
        originals[1].created_at === originals[2].created_at,
    );
    const stale = await exitCommand(b, id);
    await act(b, id, stale, 200);
    await act(b, id, command(6, 'waitlist'));
    await act(b, id, stale, 200);
    await act(c, id, await exitCommand(c, id), 200);
    await act(c, id, command(8, 'waitlist'));
    const rows = await order();
    check(rows.map((r) => r.queue_no).join() === '1,2,3,4,5');
    const ids = await Promise.all(
      [d, b, c].map(async (send) => (await mine(send)).enrollmentId),
    );
    check(ids.every((key, i) => key === rows[i + 2].id));
    check(
      (
        await Promise.all([d, b, c].map((send) => send('position', id)))
      ).join() === '1,2,3',
    );
    for (const [prior, next] of [
      [a, d],
      [d, b],
      [b, c],
    ]) {
      check((await next('position', id)) === 1);
      await act(prior, id, await exitCommand(prior, id), 200);
      check((await mine(next)).status === 'enrolled');
    }
    console.log('历史序号 1,2,3,4,5。按 3,4,5 转正。');
  } finally {
    await worker.dispose();
  }
});
function isolated() {
  return new Miniflare({
    workers: [
      {
        config: {
          name: 'enrollment-clock',
          compatibilityDate: '2026-04-01',
          env: { DB: { type: 'd1', id: 'enrollment-clock' } },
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
}
test('真实临时 D1 从 0005 补号，旧预览身份不可认领，写入前再次检查账号版本', async () => {
  const worker = isolated();
  try {
    const db = await worker.getD1Database('DB');
    await setup(db, true);
    const clock = Date.now;
    let revoke = false;
    const observed = {
      prepare: (sql) => db.prepare(sql),
      async batch(entries) {
        // 模拟另一设备在快照读取之后、写入之前使旧会话失效。实际写入仍由 D1 执行。
        if (revoke && entries.length === 2) {
          revoke = false;
          await db
            .prepare('UPDATE users SET auth_version=auth_version+1')
            .run();
        }
        return db.batch(entries);
      },
    };
    const a = await clockMember(observed, clock);
    const id = await event(db, Date.now() + 86400000);
    await db
      .prepare(
        "INSERT INTO enrollments SELECT 'old',?,id,'enrolled' FROM users",
      )
      .bind(id)
      .run();
    await db
      .prepare(
        "INSERT INTO enrollments VALUES ('z',?,'first','waitlisted'),('a',?,'next','waitlisted'),('past',?,'gone','withdrawn')",
      )
      .bind(id, id, id)
      .run();
    // 仅在语句末尾换行处拆分，触发器体及 CASE 保持完整。
    const sql = readFileSync('migrations/0006_enrollments.sql', 'utf8')
      .replaceAll('\r', '')
      .replace(/^--.*$/gm, '');
    const statements = sql
      .trim()
      .split(/;\s*\n(?=(?:ALTER|CREATE|INSERT|DROP) )/);
    await db.batch(statements.map((text) => db.prepare(text)));
    const rows = await db
      .prepare('SELECT id,queue_no,account_id FROM enrollments ORDER BY rowid')
      .all();
    check(
      rows.results.map((r) => r.id).join() === 'old,z,a,past' &&
        rows.results.every((r) => r.account_id === null),
    );
    check(rows.results[1].queue_no === 1 && rows.results[2].queue_no === 2);
    await a('GET', 'activities/' + id + '/enrollments/me', 404);
    const saved = await act(a, id, command(1, 'waitlist'));
    check(saved.data.position === 3);
    const exit = await exitCommand(a, id);
    revoke = true;
    await act(a, id, exit, 401);
    check(!revoke);
    const after = await db
      .prepare(
        'SELECT status,queue_no FROM enrollments WHERE account_id IS NOT NULL',
      )
      .first();
    check(after.status === 'waitlisted' && after.queue_no === 3);
    console.log(
      '旧预览 4 条保留，补号 1、2，新号 3。写入前账号版本变化返回 401。',
    );
  } finally {
    await worker.dispose();
  }
});
