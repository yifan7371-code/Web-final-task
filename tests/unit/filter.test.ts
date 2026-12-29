import { expect, test } from 'vitest';
import { filterActivities } from '@/domain/filter';
import type { ActivityFilterState } from '@/types';
import {
  activity,
  enrollment,
  first,
  MINUTE,
  NOW,
  second,
  store,
  third,
} from './fixtures';

const defaults: ActivityFilterState = {
  category: 'all',
  status: 'all',
  timeRange: 'all',
  keyword: '',
  showConflicts: false,
};

test('组合筛选后默认隐藏冲突，用 showConflicts 恢复显示并保留冲突资料', () => {
  const booked = activity('booked', { category: 'sports' });
  const conflict = activity('conflict', {
    category: 'tech',
    location: 'Web 实验室',
  });
  const touching = activity('touching', {
    category: 'tech',
    description: 'Web 开发讲解',
    startTime: booked.endTime,
    endTime: booked.endTime + 60 * MINUTE,
  });
  const differentWeek = activity('different-week', {
    category: 'tech',
    title: 'Web 下周交流',
    startTime: NOW + 8 * 24 * 60 * MINUTE,
    endTime: NOW + (8 * 24 * 60 + 60) * MINUTE,
  });
  const snapshot = store(
    [booked, conflict, touching, differentWeek],
    [enrollment(booked, first)],
  );
  const filters: ActivityFilterState = {
    ...defaults,
    category: 'tech',
    timeRange: 'this-week',
    status: 'enrollable',
    keyword: '  WEB  ',
  };

  expect(filterActivities(snapshot, filters, first.id, NOW)).toEqual({
    activities: [touching],
    hiddenConflictCount: 1,
    conflictsByActivityId: { conflict: [booked], touching: [] },
  });
  expect(
    filterActivities(
      snapshot,
      { ...filters, showConflicts: true },
      first.id,
      NOW,
    ),
  ).toEqual({
    activities: [conflict, touching],
    hiddenConflictCount: 0,
    conflictsByActivityId: { conflict: [booked], touching: [] },
  });
});

test('今日查标题，按照本地午夜边界包含跨午夜尚未结束的活动', () => {
  const midnight = new Date(2026, 11, 9).getTime();
  const tomorrow = new Date(2026, 11, 10).getTime();
  const crossesMidnight = activity('crosses', {
    title: 'Web 夜间讨论',
    startTime: midnight - 10 * MINUTE,
    endTime: midnight + 10 * MINUTE,
  });
  const endsAtMidnight = activity('ends', {
    title: 'Web 读书会',
    startTime: midnight - 30 * MINUTE,
    endTime: midnight,
  });
  const nextDay = activity('tomorrow', {
    title: 'Web 工作坊',
    startTime: tomorrow,
    endTime: tomorrow + 30 * MINUTE,
  });
  const snapshot = store([crossesMidnight, endsAtMidnight, nextDay]);
  expect(
    filterActivities(
      snapshot,
      { ...defaults, timeRange: 'today', keyword: 'web' },
      first.id,
      NOW,
    ).activities,
  ).toEqual([crossesMidnight]);
});

test('可候补筛选区分名额未满、候补满员、临近开场和已取消', () => {
  const available = activity('available');
  const waitlistable = activity('waitlistable', {
    startTime: NOW + 61 * MINUTE,
  });
  const full = activity('full', { waitlistLimit: 1 });
  const ending = activity('ending', { startTime: NOW + 60 * MINUTE });
  const cancelled = activity('cancelled', {
    status: 'cancelled',
    cancelReason: '改期',
  });
  const snapshot = store(
    [available, waitlistable, full, ending, cancelled],
    [
      enrollment(waitlistable, second),
      enrollment(full, second),
      enrollment(full, third, 'waitlisted'),
      enrollment(ending, second),
    ],
  );

  expect(
    filterActivities(
      snapshot,
      { ...defaults, status: 'waitlistable' },
      first.id,
      NOW,
    ).activities,
  ).toEqual([waitlistable]);
  expect(
    filterActivities(
      snapshot,
      { ...defaults, status: 'enrollable' },
      first.id,
      NOW,
    ).activities,
  ).toEqual([available]);
  expect(
    filterActivities(snapshot, defaults, first.id, NOW).activities,
  ).toEqual([available, waitlistable, full, ending]);
});
