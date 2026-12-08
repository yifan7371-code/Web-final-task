import { expect, test } from 'vitest';
import {
  findConflictingActivities,
  timeRangesOverlap,
} from '@/domain/conflict';
import {
  activity,
  enrollment,
  first,
  MINUTE,
  NOW,
  second,
  store,
} from './fixtures';

test('仅首尾相接不冲突，部分重叠在两种输入顺序下都冲突', () => {
  expect(timeRangesOverlap(9, 10, 10, 11)).toBe(false);
  expect(timeRangesOverlap(10, 11, 9, 10)).toBe(false);
  expect(timeRangesOverlap(9, 11, 10, 12)).toBe(true);
  expect(timeRangesOverlap(10, 12, 9, 11)).toBe(true);
});

test('查冲突只考虑当前用户有效报名的其他活动', () => {
  const target = activity('target');
  const partial = activity('partial', {
    startTime: target.startTime - 30 * MINUTE,
    endTime: target.startTime + MINUTE,
  });
  const touching = activity('touching', {
    startTime: NOW,
    endTime: target.startTime,
  });
  const cancelled = activity('cancelled', {
    status: 'cancelled',
    cancelReason: '改期',
  });
  const withdrawn = activity('withdrawn');
  const waiting = activity('waiting');
  const someoneElses = activity('someone-elses');
  const snapshot = store(
    [target, partial, touching, cancelled, withdrawn, waiting, someoneElses],
    [
      enrollment(target, first),
      enrollment(partial, first),
      enrollment(touching, first),
      enrollment(cancelled, first),
      enrollment(withdrawn, first, 'withdrawn'),
      enrollment(waiting, first, 'waitlisted'),
      enrollment(someoneElses, second),
    ],
  );

  expect(findConflictingActivities(snapshot, first.id, target)).toEqual([
    partial,
  ]);
  expect(findConflictingActivities(snapshot, first.id, cancelled)).toEqual([]);
});
