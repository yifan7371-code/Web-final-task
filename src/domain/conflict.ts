import type { Activity, StoreSnapshot } from '@/types';

/** 首尾相接的半开区间不重叠。 */
export function timeRangesOverlap(
  startA: number,
  endA: number,
  startB: number,
  endB: number,
): boolean {
  return startA < endB && startB < endA;
}

export function findConflictingActivities(
  snapshot: StoreSnapshot,
  userId: string,
  target: Activity,
): Activity[] {
  if (target.status === 'cancelled') return [];

  const enrolledIds = new Set(
    snapshot.enrollments
      .filter(
        (record) => record.userId === userId && record.status === 'enrolled',
      )
      .map((record) => record.activityId),
  );

  return snapshot.activities.filter(
    (activity) =>
      activity.id !== target.id &&
      activity.status === 'open' &&
      enrolledIds.has(activity.id) &&
      timeRangesOverlap(
        activity.startTime,
        activity.endTime,
        target.startTime,
        target.endTime,
      ),
  );
}
