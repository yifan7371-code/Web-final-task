import type { Activity, ActivityFilterState, StoreSnapshot } from '@/types';
import { findConflictingActivities, timeRangesOverlap } from './conflict';
import { countActivityEnrollments, isWaitlistOpen } from './enrollment';
import { getDayRange, getWeekRange } from './schedule';

export interface ActivityFilterResult {
  activities: Activity[];
  hiddenConflictCount: number;
  conflictsByActivityId: Record<string, Activity[]>;
}

function matchesAvailability(
  snapshot: StoreSnapshot,
  activity: Activity,
  status: ActivityFilterState['status'],
  now: number,
): boolean {
  if (activity.status !== 'open') return false;
  if (status === 'all') return true;
  if (activity.startTime <= now) return false;

  const hasOpenSeats =
    countActivityEnrollments(snapshot, activity.id, 'enrolled') <
    activity.capacity;
  if (status === 'enrollable') return hasOpenSeats;

  return (
    !hasOpenSeats &&
    isWaitlistOpen(activity, now) &&
    countActivityEnrollments(snapshot, activity.id, 'waitlisted') <
      activity.waitlistLimit
  );
}

export function filterActivities(
  snapshot: StoreSnapshot,
  filters: ActivityFilterState,
  userId: string,
  now: number,
): ActivityFilterResult {
  const keyword = filters.keyword.trim().toLowerCase();
  const range =
    filters.timeRange === 'today'
      ? getDayRange(now)
      : filters.timeRange === 'this-week'
        ? getWeekRange(now)
        : undefined;
  const matched = snapshot.activities.filter((activity) => {
    const matchesCategory =
      filters.category === 'all' || filters.category === activity.category;
    const matchesTime =
      !range ||
      timeRangesOverlap(
        activity.startTime,
        activity.endTime,
        range.startTime,
        range.endTime,
      );
    const matchesKeyword =
      !keyword ||
      [activity.title, activity.location, activity.description].some((text) =>
        text.toLowerCase().includes(keyword),
      );
    return (
      matchesCategory &&
      matchesTime &&
      matchesKeyword &&
      matchesAvailability(snapshot, activity, filters.status, now)
    );
  });
  const withConflicts = matched.map((activity) => ({
    activity,
    conflicts: findConflictingActivities(snapshot, userId, activity),
  }));
  const visible = withConflicts.filter(
    ({ conflicts }) => filters.showConflicts || conflicts.length === 0,
  );

  return {
    activities: visible.map(({ activity }) => activity),
    hiddenConflictCount: withConflicts.length - visible.length,
    conflictsByActivityId: Object.fromEntries(
      withConflicts.map(({ activity, conflicts }) => [activity.id, conflicts]),
    ),
  };
}
