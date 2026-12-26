import { test, expect } from 'vitest';
import {
  activity,
  enrollment,
  first,
  second,
  third,
  fourth,
  NOW,
  store,
} from './fixtures';
import { numberLegacy, queueFor, nextQueueNo } from '@/domain/queue';
import { enrollOrWaitlist, withdrawEnrollment } from '@/domain/enrollment';
import { getWaitlistPosition } from '@/components/activityPresentation';
import {
  commandOf,
  isEnrollmentResult,
  isRegistration,
} from '@/types/participation';
import { submitEnrollment, prepareExit } from '@/services/enrollmentApi';

test('旧静态数组按创建时间再按原下标处理，回拨不改变前序，退队再排用新号', () => {
  const a = activity('a', { waitlistLimit: 4 });
  const old = [
    enrollment(a, first),
    enrollment(a, second, 'waitlisted', NOW),
    enrollment(a, third, 'waitlisted', NOW - 1),
    enrollment(a, fourth, 'waitlisted', NOW),
  ];
  expect(numberLegacy(old).map((r) => r.queueNo)).toEqual([undefined, 2, 1, 3]);
  expect(old.every((r) => r.queueNo === undefined)).toBe(true);
  const left = withdrawEnrollment(store([a], old), a.id, third, NOW);
  const back = enrollOrWaitlist(
    left.snapshot,
    a.id,
    third,
    NOW - 60000,
  ).snapshot;
  expect(queueFor(back.enrollments, a.id).map((r) => r.queueNo)).toEqual([
    2, 3, 4,
  ]);
  expect(getWaitlistPosition(back.enrollments, 'a', third.id)).toBe(3);
  const promoted = withdrawEnrollment(back, 'a', first, NOW).snapshot;
  expect(promoted.enrollments[1].status).toBe('enrolled');
  expect(nextQueueNo(promoted.enrollments, 'a')).toBe(5);
});
test('原静态版跨场退出立即递补，被跳过者顺位动态前移', () => {
  const a = activity('a'),
    b = activity('b', { capacity: 2 });
  const state = store(
    [a, b],
    [
      enrollment(a, first),
      enrollment(a, second, 'waitlisted'),
      enrollment(a, third, 'waitlisted'),
      enrollment(b, second),
      enrollment(b, third),
    ],
  );
  const vacant = withdrawEnrollment(state, 'a', first, NOW).snapshot;
  const restored = withdrawEnrollment(vacant, 'b', second, NOW).snapshot;
  expect(restored.enrollments[1].status).toBe('enrolled');
  expect(getWaitlistPosition(restored.enrollments, 'a', third.id)).toBe(1);
  expect(restored.notifications).toHaveLength(3);
});
test('操作和回执严格校验身份边界、操作原号、有效顺位和迟到响应', async () => {
  const own = {
    activityId: 'a',
    enrollmentId: 'e',
    joinRequestId: 'j',
    status: 'waitlisted',
    rev: 2,
  } as const;
  expect(isRegistration(own)).toBe(true);
  expect(isRegistration({ ...own, userId: 'other' })).toBe(false);
  const cmd = prepareExit(own);
  expect(commandOf(cmd)).toEqual(cmd);
  for (const patch of [
    { expectedRev: 0 },
    { joinRequestId: '' },
    { now: 0 },
    { operation: 'enroll' },
    { actor: 'a' },
  ]) {
    expect(commandOf({ ...cmd, ...patch })).toBeNull();
  }
  const result = {
    activityId: 'a',
    enrollmentId: 'e',
    requestId: 'j',
    rev: 2,
    operation: 'waitlist',
    status: 'waitlisted',
    position: 1,
  };
  expect(isEnrollmentResult(result)).toBe(true);
  expect(isEnrollmentResult({ ...result, position: 0 })).toBe(false);
  expect(isEnrollmentResult({ ...result, operation: 'enroll' })).toBe(false);
  const controller = new AbortController();
  controller.abort();
  await expect(
    submitEnrollment('a', cmd, controller.signal),
  ).rejects.toMatchObject({ name: 'AbortError' });
});
