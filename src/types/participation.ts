import { isActivityId } from '../domain/validators';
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
  return validPosition(value, row.waitlisted) && validChoice(value, row);
}
function validChoice(
  value: Record<string, unknown>,
  row: Record<string, unknown>,
) {
  if (row.eligibility === 'LOGIN_REQUIRED')
    return value.choice === 'LOGIN_REQUIRED' && value.status === null;
  if (value.choice === 'LOGIN_REQUIRED') return false;
  if (value.status === null) return value.choice !== 'WITHDRAW';
  return (
    (value.status === 'waitlisted' || value.status === 'enrolled') &&
    ['WITHDRAW', 'STARTED', 'CANCELLED'].some(
      (choice) => value.choice === choice,
    )
  );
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
export function isEnrollmentResult(v: unknown): v is EnrollmentResult {
  if (
    !isObject(v) ||
    Object.keys(v).length !== 7 ||
    !isActivityId(v.activityId) ||
    !isActivityId(v.enrollmentId) ||
    !positive(v.rev) ||
    !isRequestId(v.requestId) ||
    !validPosition(v, Number.MAX_SAFE_INTEGER)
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
