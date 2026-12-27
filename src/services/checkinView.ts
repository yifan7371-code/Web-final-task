import { isActivityId, isTimestamp, isNonBlank } from '@/domain/validators';
import { isObject, type PublicActivity } from '@/types/publicActivity';
import type { Roster as RawRoster } from '@/types/organizerContract';
import type { Roster } from '@/types/organizer';
import { requestJson } from './httpApi';

type Arrival = {
  enrollmentId: string;
  checkedInAt: number;
  method: 'manual' | 'code';
};
type Board = Pick<PublicActivity, 'status' | 'endTime' | 'enrolled'> & {
  activityId: string;
  today: number;
  checkinCode: string | null;
  updatedAt: number | null;
  checkedIn: number;
  items: Arrival[];
};
type Fields = Record<string, unknown>;
const time = (v: unknown): v is number => isTimestamp(v) && v > 0;
const count = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
function at(v: unknown, today: number, end: number): v is number {
  return time(v) && v <= today && v < end;
}
function code(v: Fields, today: number, end: number) {
  const { checkinCode, updatedAt } = v;
  if (updatedAt !== null && !at(updatedAt, today, end)) return false;
  if (v.status === 'cancelled' || today >= end) return checkinCode === null;
  if (updatedAt === null) return checkinCode === null;
  return typeof checkinCode === 'string' && /^[0-9]{6}$/.test(checkinCode);
}
function attendance(v: unknown, today: number, end: number): v is Arrival {
  return (
    isObject(v) &&
    Object.keys(v).length === 3 &&
    isActivityId(v.enrollmentId) &&
    at(v.checkedInAt, today, end) &&
    (v.method === 'manual' || v.method === 'code')
  );
}
function validCounts({ enrolled, checkedIn, status }: Fields) {
  if (status === 'cancelled' && enrolled !== 0) return false;
  return count(enrolled) && count(checkedIn) && checkedIn <= enrolled;
}
function totals(v: Fields, today: number, end: number) {
  const { checkedIn, items } = v;
  if (!validCounts(v)) return false;
  if (!Array.isArray(items) || items.length !== checkedIn) return false;
  const seen = new Set<string>();
  for (const item of items) {
    if (!attendance(item, today, end) || seen.has(item.enrollmentId))
      return false;
    if (item.method === 'code' && v.updatedAt === null) return false;
    seen.add(item.enrollmentId);
  }
  return true;
}
export function isBoard(v: unknown, id: string): v is Board {
  return (
    isObject(v) &&
    Object.keys(v).length === 9 &&
    v.activityId === id &&
    (v.status === 'open' || v.status === 'cancelled') &&
    time(v.today) &&
    time(v.endTime) &&
    code(v, v.today, v.endTime) &&
    totals(v, v.today, v.endTime)
  );
}
function reply(status: number, v: Fields) {
  const size = Object.keys(v).length;
  if (status === 200) return v.ok === true && size === 2;
  return (
    status >= 400 &&
    v.ok === false &&
    size === 3 &&
    isNonBlank(v.code) &&
    isNonBlank(v.error)
  );
}
export function readBoard(id: string, signal: AbortSignal) {
  return requestJson(
    `/api/activities/${id}/checkins`,
    (v): v is Board => isBoard(v, id),
    { signal, redirect: 'error' },
    reply,
  );
}
function countsMatch(a: PublicActivity, raw: RawRoster) {
  const entries = raw.entries;
  return (
    raw.rev === a.rev &&
    raw.status === a.status &&
    entries.filter((e) => e.status === 'enrolled').length === a.enrolled &&
    entries.filter((e) => e.status === 'waitlisted').length === a.waitlisted
  );
}
function boardMatches(a: PublicActivity, board: Board) {
  return (
    a.checkInEnabled &&
    board.activityId === a.id &&
    board.status === a.status &&
    board.endTime === a.endTime &&
    board.enrolled === a.enrolled
  );
}
// 活动与原名单前后夹住签到读取。版本只证明报名未变化，签到本身还需逐个核对。
export function combine(
  a: PublicActivity,
  board: Board | null,
  raw: RawRoster,
): Roster | null {
  if (!countsMatch(a, raw) || a.id !== raw.activityId) return null;
  if (!board) return a.checkInEnabled ? null : raw;
  if (!boardMatches(a, board)) return null;
  const arrivals = new Map(
    board.items.map((r) => [r.enrollmentId, r.checkedInAt]),
  );
  const entries = raw.entries.map((row) => {
    if (row.status !== 'enrolled') return row;
    const checkedInAt = arrivals.get(row.enrollmentId) ?? null;
    arrivals.delete(row.enrollmentId);
    return { ...row, checkedInAt };
  });
  if (arrivals.size) return null;
  return {
    ...raw,
    entries,
    checkinCode: board.checkinCode,
    serverTime: board.today,
  };
}
