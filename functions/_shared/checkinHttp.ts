import { isActivityId } from '../../src/domain/validators';
import { AuthError, authJson, invalid, readFields } from './authHttp';
import { digest } from './password';
import { authNow, requireSession } from './sessions';
import {
  lightRequest,
  missingEvent,
  privateBatch,
  sweep,
  type Query,
  type Session,
} from './meHttp';

type Visit = { db: D1Database; viewer: Session; id: string; now: number };
type Action =
  { method: 'code'; code: string } | { method: 'manual'; enrollmentId: string };
type Row = Record<string, unknown>;

export function drawCode() {
  // 只取 20 位且拒绝大于等于一百万的值，避免取模偏差。
  for (;;) {
    const n = crypto.getRandomValues(new Uint32Array(1))[0] & 0xfffff;
    if (n < 1000000) return String(n).padStart(6, '0');
  }
}
const open = "a.check_in_enabled=1 AND a.status='open' AND a.end_time>?";
const arrival = `c.enrollment_id enrollmentId,c.checked_in_at checkedInAt,c.method`;
const active = ` FROM actor JOIN activities a JOIN enrollments e ON e.activity_id=a.id
 AND e.status='enrolled' AND e.account_id IS NOT NULL`;
function eventQuery(id: string): Query {
  return [
    `SELECT a.organizer_id IS actor.id owner,a.check_in_enabled enabled,a.status,a.end_time ends,
 a.checkin_code IS NOT NULL generated FROM actor JOIN activities a ON a.id=?`,
    id,
  ];
}
function validateEvent(row: Row | undefined, owner: boolean, now?: number) {
  if (!row) missingEvent();
  if (owner && !row.owner)
    throw new AuthError(403, 'ORGANIZER_REQUIRED', '仅本场发起人可操作。');
  if (!row.enabled)
    throw new AuthError(400, 'CHECKIN_DISABLED', '本场无需签到。');
  if (now === undefined) return;
  if (row.status !== 'open')
    throw new AuthError(409, 'ACTIVITY_CANCELLED', '活动已取消。');
  if (Number(row.ends) <= now)
    throw new AuthError(409, 'ACTIVITY_ENDED', '活动已结束。');
}
async function generate({ db, viewer, id, now }: Visit) {
  for (let i = 0; i < 4; i++) {
    const code = drawCode();
    const [event, rows] = await privateBatch(db, viewer, eventQuery(id), [
      `UPDATE activities AS a SET checkin_code=?, checkin_code_updated_at=?
 WHERE a.id=? AND a.organizer_id=(SELECT id FROM actor) AND ${open} AND a.checkin_code IS NOT ?
 RETURNING checkin_code checkinCode,checkin_code_updated_at updatedAt`,
      code,
      now,
      id,
      now,
      code,
    ]);
    validateEvent(event[0], true, now);
    if (rows.length) return authJson({ activityId: id, ...rows[0] });
  }
  throw new Error();
}
function overview(
  db: D1Database,
  viewer: Session,
  id: string,
  clock: () => number,
) {
  return sweep(
    db,
    viewer,
    clock,
    (now, rows) => arrivalSummary(id, now, rows),
    eventQuery(id),
    [
      `SELECT a.status,a.end_time endTime,a.checkin_code checkinCode,a.checkin_code_updated_at updatedAt,
 (SELECT COUNT(*) FROM enrollments e WHERE e.activity_id=a.id AND e.status='enrolled') enrolled
 FROM actor JOIN activities a ON a.organizer_id=actor.id WHERE a.id=?`,
      id,
    ],
    [
      `SELECT ${arrival}${active} JOIN activity_checkins c ON c.enrollment_id=e.id
 WHERE a.id=? AND a.organizer_id=actor.id ORDER BY c.checked_in_at,c.enrollment_id`,
      id,
    ],
  );
}
function arrivalSummary(
  id: string,
  now: number,
  [event, totals, items]: Row[][],
) {
  validateEvent(event[0], true);
  const summary = totals[0];
  const closed = summary.status !== 'open' || Number(summary.endTime) <= now;
  return authJson({
    activityId: id,
    today: now,
    ...summary,
    checkinCode: closed ? null : summary.checkinCode,
    checkedIn: items.length,
    items,
  });
}
function noMember(): never {
  throw new AuthError(403, 'ENROLLMENT_REQUIRED', '仅限本场当前正式报名者。');
}
function manualTarget(id: string, eid: string): Query {
  return [
    `SELECT e.id${active} WHERE a.id=? AND a.organizer_id=actor.id AND e.id=?`,
    id,
    eid,
  ];
}
async function revoke({ db, viewer, id, now }: Visit, eid: string) {
  const [event, member, , remaining] = await privateBatch(
    db,
    viewer,
    eventQuery(id),
    manualTarget(id, eid),
    [
      `DELETE FROM activity_checkins WHERE enrollment_id IN (SELECT e.id${active}
 WHERE a.id=? AND a.organizer_id=actor.id AND e.id=? AND ${open})`,
      id,
      eid,
      now,
    ],
    [
      'SELECT 1 FROM activity_checkins WHERE enrollment_id=? AND activity_id=?',
      eid,
      id,
    ],
  );
  validateEvent(event[0], true, now);
  if (!member.length) noMember();
  if (remaining.length) throw new Error();
  return authJson({ enrollmentId: eid, checkedIn: false });
}
const save = `INSERT INTO activity_checkins(enrollment_id,activity_id,user_id,method,operator_id,checked_in_at)
 SELECT e.id,a.id,e.account_id,?,actor.id,?${active} WHERE a.id=? AND ${open} AND `;
const once = ' ON CONFLICT(enrollment_id) DO NOTHING';
async function manual({ db, viewer, id, now }: Visit, eid: string) {
  const target = 'a.organizer_id=actor.id AND e.id=?';
  const [event, member, , rows] = await privateBatch(
    db,
    viewer,
    eventQuery(id),
    manualTarget(id, eid),
    [save + target + once, 'manual', now, id, now, eid],
    [
      `SELECT ${arrival}${active} JOIN activity_checkins c ON c.enrollment_id=e.id WHERE a.id=? AND ${target}`,
      id,
      eid,
    ],
  );
  validateEvent(event[0], true, now);
  if (!member.length) noMember();
  if (!rows.length) throw new Error();
  return authJson(rows[0]);
}

// 限频按真实账号和活动分桶。判断、错误计数、正确写入与查回首次记录在同一 D1 事务。
// 已达上限时正确与错误都返回 429，避免触发限频后仍可继续试码。
const blocked =
  'EXISTS(SELECT 1 FROM auth_limits WHERE bucket=? AND hits>=5 AND until_ms>?)';
const self = 'e.account_id=actor.id';
function countError(
  id: string,
  now: number,
  bucket: string,
  stamp: number,
  code: string,
): Query {
  return [
    `INSERT INTO auth_limits(bucket,hits,until_ms)
 SELECT ?,1,?${active} WHERE a.id=? AND ${open} AND ${self} AND a.checkin_code<>?
 ON CONFLICT(bucket) DO UPDATE SET
 hits=CASE WHEN until_ms<=? THEN 1 ELSE hits+1 END,
 until_ms=CASE WHEN until_ms<=? THEN excluded.until_ms ELSE until_ms END
 WHERE hits<5 OR until_ms<=? RETURNING hits`,
    bucket,
    stamp + 300000,
    id,
    now,
    code,
    stamp,
    stamp,
    stamp,
  ];
}
function checkAttempt(
  event: Row,
  target: Row | undefined,
  incremented: boolean,
) {
  if (!target) noMember();
  if (!event.generated)
    throw new AuthError(400, 'CODE_NOT_READY', '发起人尚未生成签到码。');
  if (target.blocked)
    throw new AuthError(429, 'CHECKIN_LIMIT', '尝试过于频繁，请稍后重试。');
  if (!target.matches) {
    if (!incremented) throw new Error();
    throw new AuthError(400, 'CODE_INCORRECT', '签到码无效，请重新核对。');
  }
}
async function verify({ db, viewer, id, now }: Visit, code: string) {
  const bucket = await digest('checkin:' + viewer.account.id + ':' + id);
  const stamp = authNow();
  const [event, target, increment, , rows] = await privateBatch(
    db,
    viewer,
    eventQuery(id),
    [
      `SELECT a.checkin_code=? AS matches,${blocked} AS blocked${active} WHERE a.id=? AND ${self}`,
      code,
      bucket,
      stamp,
      id,
    ],
    countError(id, now, bucket, stamp, code),
    [
      save + `${self} AND a.checkin_code=? AND NOT ${blocked}` + once,
      'code',
      now,
      id,
      now,
      code,
      bucket,
      stamp,
    ],
    [
      `SELECT ${arrival}${active} JOIN activity_checkins c ON c.enrollment_id=e.id WHERE a.id=? AND ${self}`,
      id,
    ],
  );
  validateEvent(event[0], false, now);
  checkAttempt(event[0], target[0], increment.length === 1);
  if (!rows.length) throw new Error();
  return authJson(rows[0]);
}

function action(input: Row): Action {
  if (Object.keys(input).length !== 2) invalid();
  const { method, code, enrollmentId } = input;
  if (method === 'manual' && isActivityId(enrollmentId))
    return { method, enrollmentId };
  if (method === 'code' && typeof code === 'string' && /^[0-9]{6}$/.test(code))
    return { method, code };
  return invalid('请核对报名编号或六位数字签到码。');
}
function methods(kind: string, eid?: string) {
  if (kind === 'checkin-code') return ['POST'];
  return eid ? ['DELETE'] : ['GET', 'POST'];
}
function readAction(request: Request, submit: boolean) {
  return request.method === 'GET'
    ? {}
    : readFields(request, submit ? ['method', 'code', 'enrollmentId'] : []);
}
export async function checkinRoute(
  db: D1Database,
  request: Request,
  path: string,
  clock: () => number = Date.now,
) {
  const match =
    /^\/api\/activities\/([^/]+)\/(checkin-code|checkins)(?:\/([^/]+))?$/.exec(
      path,
    );
  if (!match || (match[2] === 'checkin-code' && match[3])) return null;
  const [, id, kind, eid] = match;
  return lightRequest(request, methods(kind, eid), async () => {
    const viewer = await requireSession(db, request);
    if (!isActivityId(id) || (eid && !isActivityId(eid))) invalid();
    const submit = kind === 'checkins' && request.method === 'POST';
    const input = await readAction(request, submit);
    if (request.method === 'GET') return overview(db, viewer, id, clock);
    await sweep(db, viewer, clock);
    const ctx = { db, viewer, id, now: clock() };
    if (kind === 'checkin-code') return generate(ctx);
    if (eid) return revoke(ctx, eid);
    const cmd = action(input);
    return cmd.method === 'manual'
      ? manual(ctx, cmd.enrollmentId)
      : verify(ctx, cmd.code);
  });
}
