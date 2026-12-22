import { expect, test } from 'vitest';
import { updateActivity } from '@/domain/enrollment';
import {
  NOW,
  MINUTE,
  activity,
  enrollment,
  first,
  second,
  organizer,
  store,
} from './fixtures';

const original = activity('club', {
  startTime: NOW + 360 * MINUTE,
  endTime: NOW + 435 * MINUTE,
});
const lecture = activity('lecture', {
  startTime: NOW + 75 * MINUTE,
  endTime: NOW + 120 * MINUTE,
});
const before = store(
  [original, lecture],
  [enrollment(original, first), enrollment(lecture, first)],
);

test('改期与已报者现有日程重叠时整笔编辑被拒绝，原活动和名额不变', () => {
  const changed = updateActivity(
    before,
    original.id,
    { startTime: lecture.endTime - 1, capacity: 5 },
    organizer,
    NOW,
  );
  expect(changed.result).toEqual({
    ok: false,
    error: expect.stringContaining('冲突'),
  });
  expect(changed.snapshot).toEqual(before);
  expect(changed.snapshot.activities[0].capacity).toBe(1);
});

test('时间首尾相接可改期，即使候补者另有冲突也不妨碍原报名者', () => {
  const candidate = activity('candidate', {
    startTime: lecture.endTime,
    endTime: original.endTime,
  });
  const withQueue = store(
    [original, lecture, candidate],
    [
      ...before.enrollments,
      enrollment(candidate, second),
      enrollment(original, second, 'waitlisted'),
    ],
  );
  const result = updateActivity(
    withQueue,
    original.id,
    { startTime: lecture.endTime, capacity: 2 },
    organizer,
    NOW,
  );
  expect(result.result.ok).toBe(true);
  expect(result.snapshot.enrollments.at(-1)?.status).toBe('waitlisted');
  expect(result.snapshot.notifications.map((n) => n.type)).toEqual([
    'waitlist_skipped_conflict',
  ]);
});

test('改期直接进入开场前 60 分钟，当前写入结果即清退并通知一次', () => {
  const snapshot = store(
    [original],
    [enrollment(original, first), enrollment(original, second, 'waitlisted')],
  );
  const result = updateActivity(
    snapshot,
    original.id,
    { startTime: NOW + 60 * MINUTE, capacity: 2 },
    organizer,
    NOW,
  );
  expect(result.result.ok).toBe(true);
  expect(result.snapshot.enrollments.at(-1)?.status).toBe('waitlist_expired');
  expect(result.snapshot.notifications.map((n) => n.type)).toEqual([
    'waitlist_expired_1h',
  ]);
});
