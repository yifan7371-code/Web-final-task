// 徐楠 B2 dadc506 的 participantWeek.ts：保留周界、链接和半开区间。
// 在 R1 真实报名契约上新增严格路由、重报定位及取消筛选。
import type { Slot } from '@/services/memberApi';
import { isActivityId, isTimestamp } from './validators';
export const day = 86400000;
export const week = 7 * day;
const zone = 8 * 3600000;
export function monday(time: number) {
  const local = new Date(time + zone);
  return (
    local.setUTCHours(0, 0, 0, 0) - zone - ((local.getUTCDay() + 6) % 7) * day
  );
}
export function scheduleLink(id: string) {
  return '/schedule?activity=' + encodeURIComponent(id);
}
export function displayTime(v: unknown): v is number {
  return isTimestamp(v) && v > 0 && v < Date.UTC(9999, 11, 20);
}
export function weekAllowed(n: number) {
  return displayTime(n) && monday(n) === n && displayTime(n + week);
}
type Target =
  | { type: 'current' | 'inbox' | 'invalid' }
  | { type: 'week'; start: number }
  | { type: 'activity'; id: string };
export function parseSchedule(search: string): Target {
  if (!search) return { type: 'current' };
  if (search === '?view=inbox') return { type: 'inbox' };
  const match = /^\?activity=([\w-]+)$/.exec(search);
  if (match && isActivityId(match[1]))
    return { type: 'activity', id: match[1] };
  const start = Number(search.slice(6));
  if (/^\?week=[1-9]\d{0,14}$/.test(search) && weekAllowed(start))
    return { type: 'week', start };
  return { type: 'invalid' };
}
export function current(s: Slot) {
  return s.status === 'enrolled' || s.status === 'waitlisted';
}
export function focusItem(items: Slot[], id: string) {
  const same = items.filter((s) => s.id === id);
  return (
    same.find(current) ??
    same.find((s) => s.status === 'cancelled_by_activity') ??
    same.at(-1)
  );
}
export function weeklyItems<
  T extends Pick<Slot, 'startTime' | 'endTime' | 'status'>,
>(items: T[], start: number, waiting: boolean, cancelled: boolean) {
  const visible = items
    .filter((a) => {
      if (a.status === 'waitlisted') return waiting;
      if (a.status === 'cancelled_by_activity') return cancelled;
      return a.status === 'enrolled';
    })
    .sort((a, b) => a.startTime - b.startTime);
  return Array.from({ length: 7 }, (_, index) => {
    const date = start + index * day;
    return {
      date,
      entries: visible.filter(
        (a) => a.startTime < date + day && a.endTime > date,
      ),
    };
  });
}
const cn = { timeZone: 'Asia/Shanghai', hourCycle: 'h23' } as const;
const date = new Intl.DateTimeFormat('zh-CN', {
  ...cn,
  year: 'numeric',
  month: 'long',
  day: 'numeric',
});
const hm = new Intl.DateTimeFormat('zh-CN', {
  ...cn,
  hour: '2-digit',
  minute: '2-digit',
});
export const time = (v: number) => hm.format(v);
export const dateText = (v: number) => date.format(v);
export function range(v: number) {
  const first = dateText(v),
    last = dateText(v + 6 * day);
  return (
    first +
    ' — ' +
    (first.split('年')[0] === last.split('年')[0] ? last.split('年')[1] : last)
  );
}
export function shortDate(v: number) {
  return dateText(v).split('年')[1];
}
export function inDay(s: Slot, d: number) {
  return s.startTime < d + day && s.endTime > d;
}
