import { AuthError, invalid, readFields } from '../functions/_shared/authHttp';
import {
  currentSession,
  newSession,
  sessionCookie,
} from '../functions/_shared/sessions';
import { digest, randomHex } from '../functions/_shared/password';
import { withCurrentState } from '../functions/_shared/enrollmentStore';
import { organizerRoute } from '../functions/_shared/organizerHttp';
import { countActivityEnrollments } from '../src/domain/enrollment';
import {
  BALL,
  people,
  seedIds,
  addExamples,
  restoreExamples,
  resetDemo,
  setDemoRoster,
  canSetDemoRoster,
  demoCandidates,
} from './seed';
import { demoNow } from './clock';
import { exampleIds } from './examples';
import type { DemoState } from './state';

type Control = {
  marker: string;
  offset_ms: number;
  revision: number;
  key_hash: string;
  ready: number;
};
export async function loadControl(db: D1Database) {
  const config = await db
    .prepare(
      'SELECT marker,offset_ms,revision,key_hash,ready FROM demo_control WHERE id=1',
    )
    .first<Control>();
  if (!config || config.marker !== 'liyuan-demo-only-v1' || !config.key_hash)
    throw new Error('Missing demo binding');
  return config;
}
const message = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store, private', Vary: 'Cookie' },
  });
export const failure = (status: number, error: string) =>
  message({ ok: false, error, code: 'DEMO_CONTROL' }, status);
function done(...cookies: string[]) {
  const response = message({ ok: true });
  for (const cookie of cookies) response.headers.append('Set-Cookie', cookie);
  return response;
}
const secure = (request: Request) => new URL(request.url).protocol === 'https:';
const name = (request: Request) =>
  secure(request) ? '__Host-demo_tools' : 'local_demo_tools';
function ticket(request: Request, token = '') {
  return (
    name(request) +
    '=' +
    token +
    '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
    (token ? 43200 : 0) +
    (secure(request) ? '; Secure' : '')
  );
}
async function unlocked(db: D1Database, request: Request) {
  const prefix = name(request) + '=';
  const raw = request.headers
    .get('Cookie')
    ?.split(';')
    .map((v) => v.trim())
    .find((v) => v.startsWith(prefix))
    ?.slice(prefix.length);
  if (!raw || !/^[a-f0-9]{64}$/.test(raw)) return null;
  const token = await digest(raw);
  return await db
    .prepare('SELECT token FROM demo_unlocks WHERE token=? AND expires>?')
    .bind(token, Date.now())
    .first<string>('token');
}

async function status(
  db: D1Database,
  request: Request,
  cfg: Control,
  access: boolean,
) {
  const payload: DemoState = {
    ready: !!cfg.ready,
    unlocked: access,
    now: demoNow(),
    offset: cfg.offset_ms,
    revision: cfg.revision,
    people: [],
    viewer: null,
    activities: [],
    ball: BALL,
  };
  if (!access || !cfg.ready) return message(payload);
  const viewer = await currentSession(db, request);
  payload.people = people.map(({ id, nickname }) => ({ id, nickname }));
  payload.viewer = viewer?.account.id ?? null;
  return withCurrentState(
    db,
    viewer,
    null,
    (state) => {
      const busySlots = state.enrollments
        .filter((r) => r.status === 'enrolled' && canSetDemoRoster(r.userId))
        .map((r) => ({
          person: r.userId,
          slot: state.activities.find((a) => a.id === r.activityId),
        }));
      payload.activities = state.activities.map((a) => ({
        id: a.id,
        title: a.title,
        startTime: a.startTime,
        endTime: a.endTime,
        capacity: a.capacity,
        waitlistLimit: a.waitlistLimit,
        enrolled: countActivityEnrollments(state, a.id, 'enrolled'),
        waiting: countActivityEnrollments(state, a.id, 'waitlisted'),
        seed: seedIds.some((id) => id === a.id),
        owner: canSetDemoRoster(a.organizerId) ? a.organizerId : null,
        managed: canSetDemoRoster(a.organizerId) && !exampleIds.includes(a.id),
        checkInEnabled: !!a.checkInEnabled,
        candidates: canSetDemoRoster(a.organizerId)
          ? demoCandidates(
              a.title,
              a.location,
              a.organizerId,
              new Set(
                busySlots
                  .filter(
                    ({ slot }) =>
                      slot &&
                      slot.id !== a.id &&
                      slot.status === 'open' &&
                      slot.startTime < a.endTime &&
                      slot.endTime > a.startTime,
                  )
                  .map(({ person }) => person),
              ),
            )
          : [],
        cancelled: a.status === 'cancelled',
      }));
      return message(payload);
    },
    demoNow,
  );
}
async function issue(db: D1Database, request: Request, id: unknown) {
  if (typeof id !== 'string' || !people.some((u) => u.id === id))
    invalid('只能切换到预设的演示身份。');
  const version = await db
    .prepare('SELECT auth_version FROM users WHERE id=?')
    .bind(id)
    .first<number>('auth_version');
  if (!version) invalid('演示账号未初始化，请先重置数据。');
  return newSession(db, request, id, version);
}
async function changeIdentity(db: D1Database, request: Request, id: unknown) {
  const previous = await currentSession(db, request);
  const session = id === null ? null : await issue(db, request, id);
  const sql = [
    db
      .prepare('DELETE FROM sessions WHERE token_digest=? OR expires_at<=?')
      .bind(previous?.hash ?? null, Date.now()),
  ];
  if (session) sql.push(session.insert);
  await db.batch(sql);
  return session?.cookie ?? sessionCookie(request);
}
function integer(v: unknown, lo: number, hi: number) {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < lo || v > hi)
    invalid('请检查时间或人数范围。');
  return v;
}
async function changeClock(
  db: D1Database,
  cfg: Control,
  body: Record<string, unknown>,
) {
  const real = Date.now();
  const offset =
    body.real === true
      ? 0
      : body.at !== undefined
        ? integer(body.at, 1, 8640000000000000) - real
        : cfg.offset_ms + integer(body.minutes, 1, 1440) * 60000;
  if (Math.abs(offset) > 366 * 86400000)
    invalid('演示时间限实际日期前后一年内。');
  await db
    .prepare(
      'UPDATE demo_control SET offset_ms=?,revision=revision+1 WHERE id=1',
    )
    .bind(offset)
    .run();
  // 跳到截止点时立即执行原有清退规则，不需要等另一个同学刷新。
  await withCurrentState(
    db,
    null,
    null,
    () => new Response(null),
    () => Date.now() + offset,
  );
}
// 扩容走原管理接口。预设场由对应演示发起人代入，本人新建的场次沿用本人会话。
async function resize(
  db: D1Database,
  request: Request,
  id: string,
  capacity: number,
  waitlistLimit: number,
) {
  const row = await db
    .prepare('SELECT organizer_id,rev FROM activities WHERE id=?')
    .bind(id)
    .first<{ organizer_id: string; rev: number }>();
  if (!row) invalid('未找到该活动。');
  let cookie = request.headers.get('Cookie') ?? '';
  let temporary: string | null = null;
  if (people.some((p) => p.id === row.organizer_id)) {
    const session = await issue(db, request, row.organizer_id);
    cookie = session.cookie.split(';')[0];
    const result = await session.insert.run();
    if (!result.meta.changes) invalid('请重新读取发起人身份。');
    temporary = await digest(
      new URL(request.url).origin + ':' + cookie.slice(cookie.indexOf('=') + 1),
    );
  }
  try {
    const path = '/api/activities/' + id;
    const patch = new Request(new URL(path, request.url), {
      method: 'PATCH',
      headers: {
        Origin: new URL(request.url).origin,
        Cookie: cookie,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        operation: 'edit',
        requestId: crypto.randomUUID(),
        expectedRev: row.rev,
        capacity,
        waitlistLimit,
      }),
    });
    const response = await organizerRoute(db, patch, path, demoNow);
    if (!response) invalid('请确认活动编号。');
    if (!response.ok) return response;
    return done();
  } finally {
    if (temporary)
      await db
        .prepare('DELETE FROM sessions WHERE token_digest=?')
        .bind(temporary)
        .run();
  }
}
export async function controls(db: D1Database, request: Request, cfg: Control) {
  const token = await unlocked(db, request);
  if (request.method === 'GET') return status(db, request, cfg, !!token);
  if (request.method !== 'POST') return failure(405, '请使用演示站工具栏。');
  const b = await readFields(request, [
    'action',
    'id',
    'key',
    'minutes',
    'at',
    'real',
    'capacity',
    'enrolled',
    'waiting',
    'waitLimit',
  ]);
  if (b.action === 'unlock') {
    if (
      typeof b.key !== 'string' ||
      b.key.length < 24 ||
      (await digest(b.key)) !== cfg.key_hash
    )
      return failure(403, '演示密钥不正确，请使用本人的专用入口。');
    const raw = randomHex(32);
    await db.batch([
      db
        .prepare('DELETE FROM demo_unlocks WHERE expires<=? OR token=?')
        .bind(Date.now(), token),
      db
        .prepare('INSERT INTO demo_unlocks(token,expires) VALUES(?,?)')
        .bind(await digest(raw), Date.now() + 43200000),
    ]);
    return done(ticket(request, raw));
  }
  if (!token) return failure(403, '请先解锁演示工具。');
  if (b.action === 'lock') {
    await db
      .prepare('DELETE FROM demo_unlocks WHERE token=?')
      .bind(token)
      .run();
    const cookie = await changeIdentity(db, request, null);
    return done(ticket(request), cookie);
  }
  if (b.action === 'reset') {
    await resetDemo(db, Date.now());
    await db
      .prepare(
        'UPDATE demo_control SET offset_ms=0,revision=revision+1,ready=1 WHERE id=1',
      )
      .run();
    return done(sessionCookie(request));
  }
  if (!cfg.ready) invalid('请先初始化演示数据。');
  if (b.action === 'installExamples') {
    await addExamples(db, demoNow());
    return done();
  }
  if (b.action === 'restoreNotices') {
    await restoreExamples(db, demoNow(), b.id);
    return done();
  }
  if (b.action === 'switch')
    return done(await changeIdentity(db, request, b.id));
  if (b.action === 'clock') {
    await changeClock(db, cfg, b);
    return done();
  }
  if (typeof b.id !== 'string' || !/^[a-zA-Z0-9_-]{1,96}$/.test(b.id))
    invalid('请选择活动。');
  if (exampleIds.includes(b.id)) invalid('请保留通知演示场次的名单。');
  const capacity = integer(b.capacity, 1, 50),
    limit = integer(b.waitLimit, 1, 5);
  if (b.action === 'capacity')
    return resize(db, request, b.id, capacity, limit);
  if (b.action === 'roster' || b.action === 'lesson') {
    const enrolled = integer(b.enrolled, 0, capacity),
      waiting = integer(b.waiting, 0, limit);
    if (waiting && capacity !== enrolled) invalid('有空位时不能预填候补。');
    await setDemoRoster(
      db,
      b.id,
      demoNow(),
      capacity,
      enrolled,
      waiting,
      limit,
      b.action === 'lesson',
    );
    await db
      .prepare('UPDATE demo_control SET revision=revision+1 WHERE id=1')
      .run();
    return done();
  }
  return failure(400, '演示操作无效。');
}
export function asError(e: unknown) {
  if (e instanceof AuthError) return failure(e.status, e.message);
  return failure(503, '演示站暂时无法处理，请刷新后核对。');
}
