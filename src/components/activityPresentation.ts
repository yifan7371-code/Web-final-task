import type { ActivityCategory, EnrollmentRecord } from '@/types';

export const CATEGORY_LABELS: Record<ActivityCategory, string> = {
  lecture: '学术讲座',
  club: '社团文化',
  sports: '体育运动',
  volunteer: '志愿实践',
  tech: '技术分享',
};

const dateTime = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const day = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' });
const time = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function formatDateTime(timestamp: number) {
  return dateTime.format(timestamp);
}

export function formatActivityRange(start: number, end: number) {
  return dateTime.formatRange(start, end);
}

export function formatDay(timestamp: number) {
  return day.format(timestamp);
}

export function formatTime(timestamp: number) {
  return time.format(timestamp);
}

export function getWaitlistPosition(
  enrollments: EnrollmentRecord[],
  activityId: string,
  userId: string,
): number {
  return (
    enrollments
      .filter(
        (record) =>
          record.activityId === activityId && record.status === 'waitlisted',
      )
      .sort((left, right) => left.createdAt - right.createdAt)
      .findIndex((record) => record.userId === userId) + 1
  );
}
