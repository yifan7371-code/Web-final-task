import { isObject } from '@/types/publicActivity';
import {
  isActivityId,
  isNonBlank,
  isPositiveInteger,
  MAX_WAITLIST,
} from '@/domain/validators';
import { current, displayTime } from '@/domain/participantWeek';
import { requestJson } from './httpApi';

export interface Place {
  startTime: number;
  endTime: number;
  location: string;
}
export interface Slot extends Place {
  id: string;
  enrollmentId: string;
  title: string;
  checkInEnabled: boolean;
  status:
    | 'enrolled'
    | 'waitlisted'
    | 'cancelled_by_activity'
    | 'waitlist_expired'
    | 'withdrawn';
  position: number | null;
  cancelReason: string | null;
  checkedInAt: number | null;
}
export interface Agenda {
  today: number;
  items: Slot[];
}
type Info = {
  id: string;
  activityId: string;
  message: string;
  createdAt: number;
  read: boolean;
  readAt: number | null;
};
export type Notice = Info &
  (
    | { kind: 'activity_changed'; before: Place; after: Place }
    | { kind: 'activity_cancelled'; cancelReason: string }
    | {
        kind:
          | 'waitlist_promoted'
          | 'waitlist_expired_1h'
          | 'waitlist_skipped_conflict';
      }
  );
export type Inbox = { items: Notice[]; unreadCount: number };
type Row = Record<string, unknown>;
function size(v: Row, n: number) {
  return Object.keys(v).length === n;
}
function place(v: Row) {
  return (
    displayTime(v.startTime) &&
    displayTime(v.endTime) &&
    v.endTime > v.startTime &&
    isNonBlank(v.location)
  );
}
function validQueue(v: Row) {
  if (v.status !== 'waitlisted') return v.position === null;
  return (
    isPositiveInteger(v.position) &&
    v.position <= MAX_WAITLIST &&
    v.checkedInAt === null
  );
}
function validSlot(v: unknown): v is Slot {
  return (
    isObject(v) &&
    size(v, 11) &&
    place(v) &&
    isActivityId(v.id) &&
    isActivityId(v.enrollmentId) &&
    isNonBlank(v.title) &&
    typeof v.checkInEnabled === 'boolean' &&
    validQueue(v) &&
    validStatus(v)
  );
}
function validStatus(v: Row) {
  if (
    ![
      'enrolled',
      'waitlisted',
      'cancelled_by_activity',
      'withdrawn',
      'waitlist_expired',
    ].some((s) => s === v.status)
  )
    return false;
  if (v.status === 'cancelled_by_activity') return isNonBlank(v.cancelReason);
  return v.cancelReason === null;
}
function coherent(s: Slot, now: number) {
  if (s.status === 'waitlisted' && s.startTime - now <= 3600000) return false;
  if (s.checkedInAt === null) return true;
  return (
    s.checkInEnabled &&
    s.status !== 'waitlist_expired' &&
    displayTime(s.checkedInAt) &&
    s.checkedInAt < s.endTime &&
    s.checkedInAt <= now
  );
}
function unique(ids: string[]) {
  return new Set(ids).size === ids.length;
}
export function isAgenda(v: unknown): v is Agenda {
  if (
    !isObject(v) ||
    !size(v, 2) ||
    !displayTime(v.today) ||
    !Array.isArray(v.items)
  )
    return false;
  const { today, items } = v;
  return (
    items.every(validSlot) &&
    items.every((s) => coherent(s, today)) &&
    unique(items.map((s) => s.enrollmentId)) &&
    unique(items.filter(current).map((s) => s.id))
  );
}
function isPlace(v: unknown): v is Place {
  return isObject(v) && size(v, 3) && place(v);
}
function eventData(v: Row) {
  if (v.kind === 'activity_changed') {
    if (!size(v, 9) || !isPlace(v.before) || !isPlace(v.after)) return false;
    return (
      v.before.startTime !== v.after.startTime ||
      v.before.endTime !== v.after.endTime ||
      v.before.location !== v.after.location
    );
  }
  if (v.kind === 'activity_cancelled')
    return size(v, 8) && isNonBlank(v.cancelReason);
  return (
    size(v, 7) &&
    [
      'waitlist_promoted',
      'waitlist_expired_1h',
      'waitlist_skipped_conflict',
    ].some((k) => k === v.kind)
  );
}
const key = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
function validNotice(v: unknown): v is Notice {
  return (
    isObject(v) &&
    key(v.id) &&
    isActivityId(v.activityId) &&
    isNonBlank(v.message) &&
    displayTime(v.createdAt) &&
    typeof v.read === 'boolean' &&
    (v.read ? displayTime(v.readAt) : v.readAt === null) &&
    eventData(v)
  );
}
export function isInbox(v: unknown): v is Inbox {
  if (!isObject(v) || !size(v, 2) || !Array.isArray(v.items)) return false;
  const rows = v.items;
  return (
    rows.every(validNotice) &&
    unique(rows.map((n) => n.id)) &&
    v.unreadCount === rows.filter((n) => !n.read).length
  );
}
function reply(status: number, v: Row) {
  return status === 200
    ? size(v, 2) && v.ok === true
    : status >= 400 &&
        size(v, 3) &&
        v.ok === false &&
        isNonBlank(v.error) &&
        isNonBlank(v.code);
}
export const getAgenda = (signal: AbortSignal) =>
  requestJson('/api/me/schedule', isAgenda, { signal }, reply);
export const getInbox = (signal: AbortSignal) =>
  requestJson('/api/me/notices', isInbox, { signal }, reply);
export function markInbox(signal: AbortSignal, id?: string) {
  if (id !== undefined && !key(id)) throw new Error('无效通知编号');
  return requestJson(
    id ? `/api/me/notices/${id}` : '/api/me/notices',
    isInbox,
    {
      method: 'PATCH',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    },
    reply,
  );
}
