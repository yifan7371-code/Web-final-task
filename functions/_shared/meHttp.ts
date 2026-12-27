import {
  isActivityId,
  isTimestamp,
  isNonBlank,
} from '../../src/domain/validators';
import { isObject } from '../../src/types/publicActivity';
import {
  AuthError,
  authJson,
  invalid,
  readFields,
  unauthorized,
} from './authHttp';
import { withCurrentState } from './enrollmentStore';
import { digest } from './password';
import { authNow, requireSession } from './sessions';

export type Session = Awaited<ReturnType<typeof requireSession>>;
export type Query = [string, ...(string | number | null)[]];

// 三组增量路由共享同一会话边界。每条私有 SQL 都以 actor 限定读写，
// 同批重验令牌、账号版本和有效期，区分会话失效与确实没有记录。
const actorSql = `WITH actor AS (SELECT u.id,u.nickname FROM users u JOIN sessions s
 ON s.user_id=u.id AND s.auth_version=u.auth_version
 WHERE s.token_digest=? AND u.id=? AND s.expires_at>?) `;
function privateStatements(db: D1Database, viewer: Session, queries: Query[]) {
  const args = [viewer.hash, viewer.account.id, authNow()];
  return queries.map(([sql, ...params]) =>
    db.prepare(actorSql + sql).bind(...args, ...params),
  );
}
export async function privateBatch(
  db: D1Database,
  viewer: Session,
  ...queries: Query[]
) {
  const statements = privateStatements(db, viewer, [
    ['SELECT id FROM actor'],
    ...queries,
  ]);
  const [auth, ...results] =
    await db.batch<Record<string, unknown>>(statements);
  if (!auth.results.length) unauthorized();
  return results.map((r) => r.results);
}

export function missingEvent(): never {
  throw new AuthError(404, 'ACTIVITY_NOT_FOUND', '未找到这场活动。');
}
export async function lightRequest(
  request: Request,
  methods: string[],
  handle: () => Promise<Response>,
) {
  try {
    if (!methods.includes(request.method))
      throw new AuthError(405, 'METHOD_NOT_ALLOWED', '不支持此操作。');
    if (
      new URL(request.url).search ||
      Array.from(request.headers.keys()).some((k) =>
        /^x-(user|actor|organizer|owner|account|participant|operator|clock|now)(-|$)/i.test(
          k,
        ),
      )
    )
      invalid();
    if (
      request.method === 'DELETE' &&
      request.body &&
      request.headers
        .get('Content-Type')
        ?.split(';')[0]
        .trim()
        .toLowerCase() !== 'application/json'
    )
      throw new AuthError(415, 'JSON_REQUIRED', '请使用 JSON 提交。');
    return await handle();
  } catch (error) {
    const err =
      error instanceof AuthError
        ? error
        : new AuthError(
            503,
            'SERVICE_UNAVAILABLE',
            '暂时无法确认，请重新查询。',
          );
    return Response.json(
      { ok: false, code: err.code, error: err.message },
      {
        status: err.status,
        headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
      },
    );
  }
}

async function bookmarks(
  db: D1Database,
  viewer: Session,
  request: Request,
  id?: string,
) {
  if (!id) {
    const [rows] = await privateBatch(db, viewer, [
      'SELECT activity_id id FROM bookmarks JOIN actor ON user_id=actor.id ORDER BY created_at DESC,activity_id',
    ]);
    const ids = rows.map((row) => row.id);
    if (!ids.every(isActivityId)) throw new Error();
    return authJson(ids);
  }
  await readFields(request, []);
  const add = request.method === 'PUT';
  const write: Query = add
    ? [
        `INSERT INTO bookmarks(user_id,activity_id,created_at)
 SELECT actor.id,a.id,? FROM actor JOIN activities a ON a.id=?
 WHERE true ON CONFLICT(user_id,activity_id) DO NOTHING`,
        Date.now(),
        id,
      ]
    : [
        'DELETE FROM bookmarks WHERE user_id=(SELECT id FROM actor) AND activity_id=?',
        id,
      ];
  const [, result] = await privateBatch(db, viewer, write, [
    `SELECT EXISTS(SELECT 1 FROM bookmarks b JOIN actor ON b.user_id=actor.id WHERE b.activity_id=a.id) saved FROM activities a WHERE a.id=?`,
    id,
  ]);
  if (!result.length) missingEvent();
  if (result[0].saved !== Number(add)) throw new Error();
  return authJson({ activityId: id, bookmarked: add });
}

// 复用同批会话校验。清退或争用后整批重读，只交付最后一次有效快照。
export function sweep(
  db: D1Database,
  viewer: Session,
  clock: () => number,
  render: (today: number, rows: Record<string, unknown>[][]) => Response = () =>
    new Response(null),
  ...queries: Query[]
) {
  return withCurrentState(
    db,
    viewer,
    null,
    (state, rows) => render(state.now, rows),
    clock,
    false,
    privateStatements(db, viewer, queries),
  );
}
// 按真实账号查全历史，候补顺位在全场有效队列内计算。
function schedule(db: D1Database, viewer: Session, clock: () => number) {
  return sweep(
    db,
    viewer,
    clock,
    (today, [rows]) =>
      authJson({
        today,
        items: rows.map((row) => ({
          ...row,
          checkInEnabled: row.checkInEnabled === 1,
        })),
      }),
    [
      `SELECT a.id,e.id enrollmentId,a.title,a.start_time startTime,a.end_time endTime,
 a.location,a.check_in_enabled checkInEnabled,e.status,
 CASE WHEN e.status='waitlisted' THEN (SELECT COUNT(*) FROM enrollments q
 WHERE q.activity_id=e.activity_id AND q.status='waitlisted' AND q.queue_no<=e.queue_no) END position,
 CASE WHEN e.status='cancelled_by_activity' THEN a.cancel_reason END cancelReason,
 c.checked_in_at checkedInAt FROM actor JOIN enrollments e ON actor.id=e.account_id
 JOIN activities a ON e.activity_id=a.id LEFT JOIN activity_checkins c ON c.enrollment_id=e.id
 ORDER BY a.start_time,a.id,e.created_at,e.id`,
    ],
  );
}

function place(raw: unknown) {
  if (typeof raw !== 'string') throw new Error();
  const v: unknown = JSON.parse(raw);
  if (
    !isObject(v) ||
    !isTimestamp(v.startTime) ||
    !isTimestamp(v.endTime) ||
    v.startTime >= v.endTime ||
    !isNonBlank(v.location)
  )
    throw new Error();
  return { startTime: v.startTime, endTime: v.endTime, location: v.location };
}
const noticesSql = `SELECT n.enrollment_id,n.kind,n.event_key,n.activity_id activityId,n.message,
 n.created_at createdAt,n.read_at readAt,n.before_event,n.after_event,a.cancel_reason
 FROM actor JOIN enrollment_notifications n ON n.user_id=actor.id JOIN activities a ON a.id=n.activity_id
 ORDER BY n.created_at DESC,n.enrollment_id,n.kind,n.event_key`;

async function noticeKey(row: Record<string, unknown>) {
  const { enrollment_id, kind, event_key } = row;
  if (
    typeof enrollment_id !== 'string' ||
    typeof kind !== 'string' ||
    typeof event_key !== 'string'
  )
    throw new Error();
  const id = await digest(JSON.stringify([enrollment_id, kind, event_key]));
  return { id, enrollment_id, kind, event_key };
}
async function notice(row: Record<string, unknown>) {
  const { id, kind } = await noticeKey(row);
  const { activityId, message, createdAt, readAt } = row;
  const common = {
    id,
    activityId,
    kind,
    message,
    createdAt,
    readAt,
    read: readAt !== null,
  };
  if (kind === 'activity_changed')
    return {
      ...common,
      before: place(row.before_event),
      after: place(row.after_event),
    };
  if (kind === 'activity_cancelled')
    return { ...common, cancelReason: row.cancel_reason };
  return common;
}
function missingNotice(): never {
  throw new AuthError(404, 'NOTICE_NOT_FOUND', '未找到这条通知。');
}
async function markQuery(
  db: D1Database,
  viewer: Session,
  id?: string,
): Promise<Query> {
  const sql =
    'UPDATE enrollment_notifications SET read_at=COALESCE(read_at,?) WHERE user_id=(SELECT id FROM actor)';
  if (!id) return [sql + ' AND read_at IS NULL', Date.now()];
  // 不暴露 event_key（原管理请求号），也不依赖 VACUUM 后可能变化的 rowid。
  const [keys] = await privateBatch(db, viewer, [
    `SELECT enrollment_id,kind,event_key FROM enrollment_notifications JOIN actor ON user_id=actor.id`,
  ]);
  const key = (await Promise.all(keys.map(noticeKey))).find((k) => k.id === id);
  if (!key) missingNotice();
  return [
    sql + ' AND enrollment_id=? AND kind=? AND event_key=? AND read_at IS NULL',
    Date.now(),
    key.enrollment_id,
    key.kind,
    key.event_key,
  ];
}
async function inbox(
  db: D1Database,
  viewer: Session,
  mark: boolean,
  id?: string,
) {
  const writes = mark ? [await markQuery(db, viewer, id)] : [];
  const results = await privateBatch(db, viewer, ...writes, [noticesSql]);
  const items = await Promise.all(results[results.length - 1].map(notice));
  if (mark && items.some((n) => !n.read && (!id || n.id === id)))
    throw new Error();
  return authJson({ items, unreadCount: items.filter((n) => !n.read).length });
}
function allowed(kind: string, id?: string) {
  if (kind === 'bookmarks') return id ? ['PUT', 'DELETE'] : ['GET'];
  if (kind === 'notices') return id ? ['PATCH'] : ['GET', 'PATCH'];
  return ['GET'];
}
export async function meRoute(
  db: D1Database,
  request: Request,
  path: string,
  clock: () => number = Date.now,
) {
  const match = /^\/api\/me\/(bookmarks|notices|schedule)(?:\/([^/]+))?$/.exec(
    path,
  );
  if (!match || (match[1] === 'schedule' && match[2])) return null;
  const [, kind, id] = match;
  return lightRequest(request, allowed(kind, id), async () => {
    const viewer = await requireSession(db, request);
    if (id && !isActivityId(id)) invalid();
    if (kind === 'bookmarks') return bookmarks(db, viewer, request, id);
    const mark = request.method === 'PATCH';
    if (mark) await readFields(request, []);
    if (kind === 'schedule') return schedule(db, viewer, clock);
    await sweep(db, viewer, clock);
    return inbox(db, viewer, mark, id);
  });
}
