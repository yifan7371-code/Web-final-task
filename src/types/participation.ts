import { isActivityId, MAX_WAITLIST } from '../domain/validators';
import { isObject } from './publicActivity';
import { isRequestId } from './activityCreation';

const reasons = [
  'LOGIN_REQUIRED',
  'ENROLL',
  'WAITLIST',
  'WITHDRAW',
  'CANCELLED',
  'STARTED',
  'TIME_CONFLICT',
  'WAITLIST_CLOSED',
  'QUEUE_FULL',
] as const;
export type Choice = (typeof reasons)[number];
export type ActiveStatus = 'enrolled' | 'waitlisted';
export interface Participation {
  choice: Choice;
  status: ActiveStatus | null;
  position: number | null;
  cutoff: number;
  waitlistOpen: boolean;
}
export interface ActiveRegistration {
  activityId: string;
  enrollmentId: string;
  joinRequestId: string;
  status: ActiveStatus;
  rev: number;
}
export type EnrollmentCommand = { requestId: string; expectedRev: number } & (
  | { operation: 'enroll' | 'waitlist' }
  | { operation: 'withdraw'; enrollmentId: string; joinRequestId: string }
);
export type EnrollmentResult = {
  activityId: string;
  requestId: string;
  operation: EnrollmentCommand['operation'];
  rev: number;
  enrollmentId: string;
  status: ActiveStatus | 'withdrawn';
  position: number | null;
};

function positive(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
}
function validPosition(value: Record<string, unknown>, limit: number) {
  return value.status === 'waitlisted'
    ? positive(value.position) && value.position <= limit
    : value.position === null;
}
export function isParticipation(
  value: unknown,
  row: Record<string, unknown>,
): value is Participation {
  if (
    !isObject(value) ||
    Object.keys(value).length !== 5 ||
    typeof row.startTime !== 'number' ||
    typeof row.waitlisted !== 'number' ||
    value.cutoff !== row.startTime - 3600000 ||
    typeof value.waitlistOpen !== 'boolean' ||
    !reasons.some((reason) => reason === value.choice)
  )
    return false;
  return (
    validPosition(value, row.waitlisted) &&
    validState(value, row) &&
    validChoice(value, row)
  );
}

// 列表、详情和冲突后的重读共用。只核对同一份回包，不拿浏览器时钟推断服务端截止。
function validState(v: Record<string, unknown>, row: Record<string, unknown>) {
  if (v.status === 'enrolled' && !positive(row.enrolled)) return false;
  // 取消前的身份只在发起人历史名单保留，不能作为当前本人资格回显。
  if (row.status === 'cancelled')
    return !v.waitlistOpen && v.status === null && v.position === null;
  // 正常开放的场次到期会先清退，已正式报名的人仍保留。
  return v.waitlistOpen === true || row.waitlisted === 0;
}

function availableChoice(
  v: Record<string, unknown>,
  row: Record<string, unknown>,
) {
  // 所有候补者都撞期时仍可有人排队、同时存在空位。
  if (v.choice === 'TIME_CONFLICT') return true;
  if (row.remaining !== 0) return v.choice === 'ENROLL';
  if (!v.waitlistOpen) return v.choice === 'WAITLIST_CLOSED';
  return (
    v.choice ===
    (row.waitlisted === row.waitlistLimit ? 'QUEUE_FULL' : 'WAITLIST')
  );
}
function validChoice(
  value: Record<string, unknown>,
  row: Record<string, unknown>,
) {
  if (row.eligibility === 'LOGIN_REQUIRED')
    return value.choice === 'LOGIN_REQUIRED' && value.status === null;
  if (
    value.status !== null &&
    value.status !== 'waitlisted' &&
    value.status !== 'enrolled'
  )
    return false;
  if (row.status === 'cancelled') return value.choice === 'CANCELLED';
  if (value.choice === 'STARTED') return value.waitlistOpen === false;
  if (value.status !== null) return value.choice === 'WITHDRAW';
  return availableChoice(value, row);
}
export function isRegistration(v: unknown): v is ActiveRegistration {
  return (
    isObject(v) &&
    Object.keys(v).length === 5 &&
    isActivityId(v.activityId) &&
    isActivityId(v.enrollmentId) &&
    isRequestId(v.joinRequestId) &&
    positive(v.rev) &&
    (v.status === 'enrolled' || v.status === 'waitlisted')
  );
}
// 只从允许字段重新组装，固定顺序用于回执内容摘要，不能带入客户端身份或时间。
export function commandOf(v: unknown): EnrollmentCommand | null {
  if (!isObject(v) || !isRequestId(v.requestId) || !positive(v.expectedRev))
    return null;
  const { requestId, expectedRev, operation } = v;
  if (operation === 'withdraw') return withdrawal(v, requestId, expectedRev);
  if (
    Object.keys(v).length !== 3 ||
    (operation !== 'enroll' && operation !== 'waitlist')
  )
    return null;
  return { requestId, expectedRev, operation };
}
function withdrawal(
  v: Record<string, unknown>,
  requestId: string,
  expectedRev: number,
): EnrollmentCommand | null {
  const { enrollmentId, joinRequestId } = v;
  if (
    Object.keys(v).length !== 5 ||
    !isActivityId(enrollmentId) ||
    !isRequestId(joinRequestId)
  )
    return null;
  return {
    requestId,
    expectedRev,
    operation: 'withdraw',
    enrollmentId,
    joinRequestId,
  };
}
// 历史顺位对应入队时的上限，不能用递补后的实时人数否定原回执。
export function isEnrollmentResult(
  v: unknown,
  originalLimit = MAX_WAITLIST,
): v is EnrollmentResult {
  if (
    !isObject(v) ||
    Object.keys(v).length !== 7 ||
    !isActivityId(v.activityId) ||
    !isActivityId(v.enrollmentId) ||
    !positive(v.rev) ||
    !isRequestId(v.requestId) ||
    !validPosition(v, Math.min(MAX_WAITLIST, originalLimit))
  )
    return false;
  return matchesStatus(v);
}
function matchesStatus(v: Record<string, unknown>) {
  return (
    (v.operation === 'enroll' && v.status === 'enrolled') ||
    (v.operation === 'waitlist' && v.status === 'waitlisted') ||
    (v.operation === 'withdraw' && v.status === 'withdrawn')
  );
}
