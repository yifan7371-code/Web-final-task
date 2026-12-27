import {
  isActivityCategory,
  isActivityId,
  isPositiveInteger,
  isTimestamp,
  MAX_WAITLIST,
} from '../domain/validators';
import {
  isRequestId,
  activityTextField,
  type CreateActivity,
} from './activityCreation';
import { isObject } from './publicActivity';
import type { EnrollmentStatus } from './enrollment';
import type { ActivityStatus } from './activity';
import type { ActiveStatus } from './participation';

export type EditFields = Omit<CreateActivity, 'requestId' | 'checkInEnabled'>;
type Version = { requestId: string; expectedRev: number };
export type EditCommand = Version & { operation: 'edit' } & Partial<EditFields>;
export type CancelCommand = Version & {
  operation: 'cancel';
  reason: string;
  confirmed: true;
};
export type ManagementCommand = EditCommand | CancelCommand;
export interface ManagementReceipt {
  activityId: string;
  requestId: string;
  operation: ManagementCommand['operation'];
  rev: number;
  status: ActivityStatus;
  checkInEnabled: boolean;
}
export type RosterEntry = {
  enrollmentId: string;
  nickname: string;
  checkedInAt?: number | null;
  position: number | null;
} & (
  | { status: ActiveStatus; endedAs: null }
  | {
      status: Exclude<EnrollmentStatus, ActiveStatus>;
      endedAs?: ActiveStatus | null;
    }
);
export interface Roster {
  activityId: string;
  rev: number;
  status: ActivityStatus;
  cancelReason: string | null;
  entries: RosterEntry[];
  // 兼容 0007。字段缺失表示尚无签到服务，null 表示尚未生成。
  checkinCode?: string | null;
  serverTime?: number;
}
const mutable = [
  'title',
  'category',
  'description',
  'location',
  'startTime',
  'endTime',
  'capacity',
  'waitlistLimit',
] as const;
const base = ['operation', 'requestId', 'expectedRev'];
export const editFields = [...base, ...mutable];
export const cancelFields = [...base, 'reason', 'confirmed'];

function timestamp(value: unknown) {
  return isTimestamp(value) && value > 0 ? value : null;
}
function queueLimit(value: unknown) {
  return isPositiveInteger(value) && value <= MAX_WAITLIST ? value : null;
}
function parseField(key: (typeof mutable)[number], value: unknown) {
  switch (key) {
    case 'capacity':
      return isPositiveInteger(value) ? value : null;
    case 'waitlistLimit':
      return queueLimit(value);
    case 'category':
      return isActivityCategory(value) ? value : null;
    case 'startTime':
    case 'endTime':
      return timestamp(value);
    default:
      return activityTextField(value) || null;
  }
}
function edit(
  input: Record<string, unknown>,
  version: Version,
): EditCommand | null {
  if (Object.keys(input).some((k) => !editFields.includes(k))) return null;
  const changes: Partial<EditFields> = {};
  // 固定顺序和文字规范化后再绑定原号。PATCH 只允许白名单字段。
  for (const key of mutable) {
    if (!Object.hasOwn(input, key)) continue;
    const value = parseField(key, input[key]);
    if (value === null) return null;
    Object.assign(changes, { [key]: value });
  }
  if (!Object.keys(changes).length) return null;
  if (
    changes.startTime &&
    changes.endTime &&
    changes.startTime >= changes.endTime
  )
    return null;
  return { ...version, operation: 'edit', ...changes };
}
export function managementCommand(input: unknown): ManagementCommand | null {
  if (
    !isObject(input) ||
    !isRequestId(input.requestId) ||
    !isPositiveInteger(input.expectedRev)
  )
    return null;
  const version = {
    requestId: input.requestId,
    expectedRev: input.expectedRev,
  };
  if (input.operation === 'edit') return edit(input, version);
  const reason = activityTextField(input.reason);
  if (
    input.operation !== 'cancel' ||
    !reason ||
    input.confirmed !== true ||
    Object.keys(input).some((k) => !cancelFields.includes(k))
  )
    return null;
  return { ...version, operation: 'cancel', reason, confirmed: true };
}
export function isManagementReceipt(v: unknown): v is ManagementReceipt {
  if (
    !isObject(v) ||
    Object.keys(v).length !== 6 ||
    !isActivityId(v.activityId) ||
    !isRequestId(v.requestId) ||
    !isPositiveInteger(v.rev) ||
    typeof v.checkInEnabled !== 'boolean'
  )
    return false;
  return v.operation === 'edit'
    ? v.status === 'open'
    : v.operation === 'cancel' && v.status === 'cancelled';
}

function entryFields(v: Record<string, unknown>) {
  // 旧历史可能没有结束前的身份，数据库升级后则是 null。有效记录仍要求五个字段。
  if (
    v.checkedInAt != null &&
    (!isTimestamp(v.checkedInAt) || v.checkedInAt <= 0)
  )
    return false;
  const keys = [
    'enrollmentId',
    'nickname',
    'position',
    'status',
    'endedAs',
    'checkedInAt',
  ];
  return Object.keys(v).every((key) => keys.includes(key));
}
function validEntry(v: unknown): v is RosterEntry {
  if (
    !isObject(v) ||
    !entryFields(v) ||
    !isActivityId(v.enrollmentId) ||
    !activityTextField(v.nickname)
  )
    return false;
  if (v.status === 'waitlisted')
    return (
      v.endedAs === null &&
      isPositiveInteger(v.position) &&
      v.position <= MAX_WAITLIST
    );
  if (v.position !== null) return false;
  if (v.status === 'enrolled') return v.endedAs === null;
  return validHistory(v);
}
function validHistory(v: Record<string, unknown>) {
  const unrecorded = !Object.hasOwn(v, 'endedAs') || v.endedAs === null;
  if (v.status === 'waitlist_expired')
    return unrecorded || v.endedAs === 'waitlisted';
  return (
    (v.status === 'withdrawn' || v.status === 'cancelled_by_activity') &&
    (unrecorded || v.endedAs === 'waitlisted' || v.endedAs === 'enrolled')
  );
}
function ordered(entries: RosterEntry[], cancelled: boolean) {
  let position = 0;
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.enrollmentId)) return false;
    seen.add(entry.enrollmentId);
    // 同一场活动取消后不能重新开放，因此开放名单不能带有本场取消产生的记录。
    if (!cancelled && entry.status === 'cancelled_by_activity') return false;
    if (
      cancelled &&
      (entry.status === 'enrolled' || entry.status === 'waitlisted')
    )
      return false;
    if (entry.status === 'waitlisted' && entry.position !== ++position)
      return false;
  }
  return true;
}
function validEntries(items: unknown): items is RosterEntry[] {
  return Array.isArray(items) && items.every(validEntry);
}
function privateFields(row: Record<string, unknown>) {
  const allowed = [
    'activityId',
    'rev',
    'status',
    'cancelReason',
    'entries',
    'serverTime',
    'checkinCode',
  ];
  if (!Object.keys(row).every((key) => allowed.includes(key))) return false;
  if (row.serverTime !== undefined && !isTimestamp(row.serverTime))
    return false;
  const code = row.checkinCode;
  return (
    code === undefined ||
    code === null ||
    (typeof code === 'string' && /^\d{6}$/.test(code))
  );
}
export function isRoster(v: unknown): v is Roster {
  if (
    !isObject(v) ||
    !privateFields(v) ||
    !isActivityId(v.activityId) ||
    !isPositiveInteger(v.rev) ||
    !validEntries(v.entries)
  )
    return false;
  if (v.status === 'open')
    return v.cancelReason === null && ordered(v.entries, false);
  return (
    v.status === 'cancelled' &&
    validReason(v.cancelReason) &&
    ordered(v.entries, true)
  );
}
function validReason(value: unknown) {
  return value === null || Boolean(activityTextField(value));
}
