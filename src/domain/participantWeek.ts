import type { Slot } from '@/services/participantSchedule';
export const day = 86400000;
export const week = 7 * day;
const zone = 8 * 3600000;
// 东八区周一零点为界，不依赖访问者设备所在时区。
export function monday(time: number) {
  const local = new Date(time + zone);
  return (
    local.setUTCHours(0, 0, 0, 0) - zone - ((local.getUTCDay() + 6) % 7) * day
  );
}
export function scheduleLink(id: string) {
  return '/schedule?activity=' + encodeURIComponent(id);
}
export function weeklyItems(
  items: Slot[],
  start: number,
  waiting: boolean,
  history: boolean,
) {
  const visible = items
    .filter((a) => {
      if (a.status === 'waitlisted') return waiting;
      if (a.status !== 'enrolled') return history;
      return true;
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
