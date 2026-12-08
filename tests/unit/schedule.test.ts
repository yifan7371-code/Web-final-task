import { expect, test } from 'vitest';
import { cancelActivity } from '@/domain/enrollment';
import {
  buildWeeklySchedule,
  getDayRange,
  getWeekRange,
} from '@/domain/schedule';
import {
  activity,
  enrollment,
  first,
  MINUTE,
  NOW,
  organizer,
  second,
  store,
} from './fixtures';

test.each([
  [-1, new Date(2026, 10, 30).getTime(), new Date(2026, 11, 7).getTime()],
  [0, new Date(2026, 11, 7).getTime(), new Date(2026, 11, 14).getTime()],
  [1, new Date(2026, 11, 14).getTime(), new Date(2026, 11, 21).getTime()],
])('周偏移 %i 从本地周一到下周一', (offset, startTime, endTime) => {
  expect(getWeekRange(NOW, offset)).toEqual({ startTime, endTime });
});

test('午夜发生夏令时跳变时，第二天的边界仍取当天起点', () => {
  const now = new Date(2019, 8, 8, 12).getTime();
  expect(getDayRange(now)).toEqual({
    startTime: new Date(2019, 8, 8).getTime(),
    endTime: new Date(2019, 8, 9).getTime(),
  });
});

test('只显示本人报名和可选候补，跨午夜活动按天裁切', () => {
  const midnight = new Date(2026, 11, 10).getTime();
  const crosses = activity('crosses', {
    startTime: midnight - MINUTE,
    endTime: midnight + MINUTE,
  });
  const waitlisted = activity('waitlisted', {
    startTime: midnight + MINUTE,
    endTime: midnight + 2 * MINUTE,
  });
  const withdrawn = activity('withdrawn');
  const other = activity('other');
  const snapshot = store(
    [crosses, waitlisted, withdrawn, other],
    [
      enrollment(crosses, first),
      enrollment(waitlisted, first, 'waitlisted'),
      enrollment(withdrawn, first, 'withdrawn'),
      enrollment(other, second),
    ],
  );
  const confirming = buildWeeklySchedule(snapshot, first.id, NOW);
  expect(confirming.days).toHaveLength(7);
  expect(confirming.days.flatMap(({ entries }) => entries)).toMatchObject([
    {
      activity: { id: 'crosses' },
      startTime: midnight - MINUTE,
      endTime: midnight,
    },
    {
      activity: { id: 'crosses' },
      startTime: midnight,
      endTime: midnight + MINUTE,
    },
  ]);

  const withWaitlist = buildWeeklySchedule(snapshot, first.id, NOW, 0, true);
  expect(
    withWaitlist.days[3].entries.map(({ enrollment: { status } }) => status),
  ).toEqual(['enrolled', 'waitlisted']);
  expect(
    buildWeeklySchedule(snapshot, first.id, NOW, 1, true).days.flatMap(
      ({ entries }) => entries,
    ),
  ).toEqual([]);
});

test('默认保留发起者取消的日程项，关闭 includeCancelled 时隐藏', () => {
  const cancelled = activity('cancelled');
  const active = activity('active', {
    startTime: cancelled.startTime - 60 * MINUTE,
    endTime: cancelled.startTime,
  });
  const snapshot = store(
    [active, cancelled],
    [
      enrollment(active, first),
      enrollment(cancelled, first),
      enrollment(cancelled, second, 'waitlisted'),
    ],
  );
  const reason = '活动场地关闭';
  const change = cancelActivity(snapshot, cancelled.id, reason, organizer, NOW);
  expect(change.result.ok).toBe(true);

  const schedule = buildWeeklySchedule(change.snapshot, first.id, NOW);
  expect(schedule.days.flatMap(({ entries }) => entries)).toMatchObject([
    {
      activity: { id: 'active', status: 'open' },
      enrollment: { status: 'enrolled' },
    },
    {
      activity: { id: 'cancelled', status: 'cancelled', cancelReason: reason },
      enrollment: { status: 'cancelled_by_activity' },
    },
  ]);
  const originalWaitlist = buildWeeklySchedule(change.snapshot, second.id, NOW);
  expect(originalWaitlist.days.flatMap(({ entries }) => entries)).toMatchObject(
    [
      {
        activity: { id: 'cancelled' },
        enrollment: { status: 'cancelled_by_activity' },
      },
    ],
  );

  const hidden = buildWeeklySchedule(
    change.snapshot,
    first.id,
    NOW,
    0,
    false,
    false,
  );
  expect(hidden.days.flatMap(({ entries }) => entries)).toMatchObject([
    { activity: { id: 'active' } },
  ]);
});
