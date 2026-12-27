import type { Activity } from './activity';
import { isParticipation, type Participation } from './participation';
import { coverPath, validCoverVersion } from './activityCover';
import {
  isActivityCategory,
  isActivityId,
  isNonBlank,
  MAX_WAITLIST,
} from '../domain/validators';

export interface PublicActivity extends Pick<
  Activity,
  | 'id'
  | 'title'
  | 'category'
  | 'description'
  | 'location'
  | 'startTime'
  | 'endTime'
  | 'capacity'
  | 'waitlistLimit'
> {
  enrolled: number;
  waitlisted: number;
  remaining: number;
  rev: number;
  checkInEnabled: boolean;
  coverUrl: string | null;
  coverAlt: string;
  coverVersion: number;
  // 登录状态不等同于已具备报名资格。
  eligibility: 'LOGIN_REQUIRED' | 'AUTHENTICATED';
  status: 'open' | 'cancelled';
  participation: Participation;
}

export type HttpResult<T> =
  { ok: true; data: T } | { ok: false; code: string; error: string };

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validOccupancy(row: Record<string, unknown>) {
  // 取消后保留容量和历史，当前人数必须归零。开放场次仍允许空位与撞期候补并存。
  return (
    row.status !== 'cancelled' || (row.enrolled === 0 && row.waitlisted === 0)
  );
}
function validCounts(row: Record<string, unknown>) {
  return (
    validOccupancy(row) &&
    isCount(row.capacity) &&
    row.capacity > 0 &&
    isCount(row.enrolled) &&
    row.enrolled <= row.capacity &&
    row.remaining === row.capacity - row.enrolled &&
    isCount(row.waitlistLimit) &&
    row.waitlistLimit <= MAX_WAITLIST &&
    isCount(row.waitlisted) &&
    row.waitlisted <= row.waitlistLimit
  );
}

function validTimes(row: Record<string, unknown>) {
  return (
    isCount(row.startTime) &&
    isCount(row.endTime) &&
    row.startTime < row.endTime &&
    row.endTime <= 8.64e15
  );
}

function validIdentity(row: Record<string, unknown>) {
  return (
    isActivityId(row.id) &&
    isNonBlank(row.title) &&
    isActivityCategory(row.category) &&
    isNonBlank(row.location) &&
    isNonBlank(row.description)
  );
}

function validCover(value: Record<string, unknown>) {
  return (
    isActivityId(value.id) &&
    isNonBlank(value.coverAlt) &&
    validCoverVersion(value.coverVersion) &&
    value.coverUrl ===
      (value.coverVersion === 0
        ? null
        : coverPath(value.id, value.coverVersion))
  );
}

export function isPublicActivity(value: unknown): value is PublicActivity {
  return (
    isObject(value) &&
    validIdentity(value) &&
    validCover(value) &&
    validCounts(value) &&
    validTimes(value) &&
    validAccess(value) &&
    isCount(value.rev) &&
    value.rev > 0 &&
    typeof value.checkInEnabled === 'boolean'
  );
}

function validAccess(row: Record<string, unknown>) {
  return (
    (row.status === 'open' || row.status === 'cancelled') &&
    (row.eligibility === 'LOGIN_REQUIRED' ||
      row.eligibility === 'AUTHENTICATED') &&
    isParticipation(row.participation, row)
  );
}

export function isActivityList(value: unknown): value is PublicActivity[] {
  return (
    Array.isArray(value) &&
    value.every(isPublicActivity) &&
    new Set(value.map((item) => item.id)).size === value.length
  );
}
