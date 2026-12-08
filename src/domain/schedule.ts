import type { Activity, EnrollmentRecord, StoreSnapshot } from '@/types';
import { timeRangesOverlap } from './conflict';

export interface TimeRange {
  startTime: number;
  endTime: number;
}

export interface ScheduleEntry extends TimeRange {
  activity: Activity;
  enrollment: EnrollmentRecord;
}

export interface ScheduleDay extends TimeRange {
  entries: ScheduleEntry[];
}

export interface WeekSchedule extends TimeRange {
  days: ScheduleDay[];
}

function addCalendarDays(timestamp: number, days: number): number {
  const date = new Date(timestamp);
  date.setDate(date.getDate() + days);
  return date.setHours(0, 0, 0, 0);
}

export function getDayRange(now: number): TimeRange {
  const startTime = new Date(now).setHours(0, 0, 0, 0);
  return { startTime, endTime: addCalendarDays(startTime, 1) };
}

export function getWeekRange(now: number, weekOffset = 0): TimeRange {
  const today = getDayRange(now).startTime;
  const daysSinceMonday = (new Date(today).getDay() + 6) % 7;
  const startTime = addCalendarDays(today, weekOffset * 7 - daysSinceMonday);
  return { startTime, endTime: addCalendarDays(startTime, 7) };
}

function getScheduleActivities(
  snapshot: StoreSnapshot,
  userId: string,
  includeWaitlisted: boolean,
  includeCancelled: boolean,
) {
  const activities = new Map(
    snapshot.activities.map((activity) => [activity.id, activity]),
  );
  return snapshot.enrollments
    .filter((enrollment) => enrollment.userId === userId)
    .flatMap((enrollment) => {
      const activity = activities.get(enrollment.activityId);
      if (!activity) return [];

      const { status } = enrollment;
      const isVisible =
        activity.status === 'cancelled'
          ? includeCancelled && status === 'cancelled_by_activity'
          : status === 'enrolled' ||
            (includeWaitlisted && status === 'waitlisted');
      return isVisible ? [{ activity, enrollment }] : [];
    })
    .sort((left, right) => left.activity.startTime - right.activity.startTime);
}

export function buildWeeklySchedule(
  snapshot: StoreSnapshot,
  userId: string,
  now: number,
  weekOffset = 0,
  includeWaitlisted = false,
  includeCancelled = true,
): WeekSchedule {
  const week = getWeekRange(now, weekOffset);
  const scheduled = getScheduleActivities(
    snapshot,
    userId,
    includeWaitlisted,
    includeCancelled,
  );
  const days = Array.from({ length: 7 }, (_, index) => {
    const startTime = addCalendarDays(week.startTime, index);
    const endTime = addCalendarDays(week.startTime, index + 1);
    const entries = scheduled
      .filter(({ activity }) =>
        timeRangesOverlap(
          activity.startTime,
          activity.endTime,
          startTime,
          endTime,
        ),
      )
      .map(({ activity, enrollment }) => ({
        activity,
        enrollment,
        startTime: Math.max(activity.startTime, startTime),
        endTime: Math.min(activity.endTime, endTime),
      }));

    return { startTime, endTime, entries };
  });
  return { ...week, days };
}
