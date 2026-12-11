import { expect, test } from 'vitest';
import { updateActivity, withdrawEnrollment } from '@/domain/enrollment';
import { isNotificationItem } from '@/domain/validators';
import {
  activity,
  enrollment,
  first,
  second,
  third,
  fourth,
  organizer,
  store,
  NOW,
  MINUTE,
} from './fixtures';

test('一次扩容多个席位，按入队顺序递补并逐人通知，保持原始输入不变', () => {
  const target = activity('target', { waitlistLimit: 3 });
  const before = store(
    [target],
    [
      enrollment(target, first),
      enrollment(target, fourth, 'waitlisted', NOW - MINUTE),
      enrollment(target, second, 'waitlisted', NOW - 3 * MINUTE),
      enrollment(target, third, 'waitlisted', NOW - 2 * MINUTE),
    ],
  );
  const copy = structuredClone(before);
  const changed = updateActivity(
    before,
    target.id,
    { capacity: 3 },
    organizer,
    NOW,
  );
  expect(changed.result.ok).toBe(true);
  expect(
    changed.snapshot.enrollments
      .filter((r) => r.status === 'enrolled')
      .map((r) => r.userId),
  ).toEqual([first.id, second.id, third.id]);
  expect(changed.snapshot.notifications.map((n) => n.userId)).toEqual([
    second.id,
    third.id,
  ]);
  expect(before).toEqual(copy);
});

test('扩容跳过撞期者并告知原因，顺延下一位，重复编辑不重复发送跳过通知', () => {
  const target = activity('target');
  const conflict = activity('conflict', { title: '已报的冲突活动' });
  const before = store(
    [target, conflict],
    [
      enrollment(target, first),
      enrollment(target, second, 'waitlisted', NOW - 3 * MINUTE),
      enrollment(target, third, 'waitlisted', NOW - MINUTE),
      enrollment(conflict, second),
    ],
  );
  const changed = updateActivity(
    before,
    target.id,
    { capacity: 2 },
    organizer,
    NOW,
  );
  expect(
    changed.snapshot.enrollments.find((r) => r.userId === third.id)?.status,
  ).toBe('enrolled');
  expect(
    changed.snapshot.enrollments.find(
      (r) => r.activityId === target.id && r.userId === second.id,
    )?.status,
  ).toBe('waitlisted');
  const notice = changed.snapshot.notifications.find(
    (n) => n.type === 'waitlist_skipped_conflict',
  );
  expect(notice).toMatchObject({ userId: second.id, read: false });
  expect(notice?.message).toContain(conflict.title);
  expect(isNotificationItem(notice)).toBe(true);
  const again = updateActivity(
    changed.snapshot,
    target.id,
    { capacity: 3 },
    organizer,
    NOW,
  );
  expect(
    again.snapshot.notifications.filter(
      (n) => n.type === 'waitlist_skipped_conflict',
    ),
  ).toHaveLength(1);
});

test('退出也使用同一规则，撞期顺延须留下原因通知', () => {
  const target = activity('target');
  const conflict = activity('conflict');
  const before = store(
    [target, conflict],
    [
      enrollment(target, first),
      enrollment(target, second, 'waitlisted', NOW - 2 * MINUTE),
      enrollment(target, third, 'waitlisted', NOW - MINUTE),
      enrollment(conflict, second),
    ],
  );
  const changed = withdrawEnrollment(before, target.id, first, NOW);
  expect(changed.snapshot.notifications.map((n) => n.type)).toEqual([
    'waitlist_skipped_conflict',
    'waitlist_promoted',
  ]);
});

test.each([60, 59])(
  '距开始 %i 分钟扩容先清退候补，不能复活或递补',
  (minutes) => {
    const target = activity('target', { startTime: NOW + minutes * MINUTE });
    const before = store(
      [target],
      [enrollment(target, first), enrollment(target, second, 'waitlisted')],
    );
    const changed = updateActivity(
      before,
      target.id,
      { capacity: 2 },
      organizer,
      NOW,
    );
    expect(changed.result.ok).toBe(true);
    expect(changed.snapshot.enrollments[1].status).toBe('waitlist_expired');
    expect(changed.snapshot.notifications.map((n) => n.type)).toEqual([
      'waitlist_expired_1h',
    ]);
  },
);

test('同毫秒入队保持输入先后；扩容到大于队列长度时不会凭空生成报名', () => {
  const target = activity('target');
  const before = store(
    [target],
    [
      enrollment(target, first),
      enrollment(target, third, 'waitlisted'),
      enrollment(target, second, 'waitlisted'),
    ],
  );
  const changed = updateActivity(
    before,
    target.id,
    { capacity: 10 },
    organizer,
    NOW,
  );
  expect(changed.snapshot.notifications.map((n) => n.userId)).toEqual([
    third.id,
    second.id,
  ]);
  expect(changed.snapshot.enrollments).toHaveLength(3);
});

test('距开场 61 分钟仍可扩容递补', () => {
  const target = activity('target', { startTime: NOW + 61 * MINUTE });
  const before = store(
    [target],
    [enrollment(target, first), enrollment(target, second, 'waitlisted')],
  );
  const change = updateActivity(
    before,
    target.id,
    { capacity: 2 },
    organizer,
    NOW,
  );
  expect(change.snapshot.enrollments[1].status).toBe('enrolled');
  expect(change.snapshot.notifications[0].type).toBe('waitlist_promoted');
});

test('所有候补都撞期时保持空位，后续退出冲突再编辑可递补', () => {
  const target = activity('target');
  const booked = activity('booked');
  const before = store(
    [target, booked],
    [
      enrollment(target, first),
      enrollment(target, second, 'waitlisted'),
      enrollment(booked, second),
    ],
  );
  const expanded = updateActivity(
    before,
    target.id,
    { capacity: 2 },
    organizer,
    NOW,
  );
  expect(
    expanded.snapshot.enrollments.filter(
      (r) => r.activityId === target.id && r.status === 'enrolled',
    ),
  ).toHaveLength(1);
  const freed = withdrawEnrollment(expanded.snapshot, booked.id, second, NOW);
  const retried = updateActivity(
    freed.snapshot,
    target.id,
    { capacity: 2 },
    organizer,
    NOW,
  );
  expect(retried.snapshot.enrollments[1].status).toBe('enrolled');
  expect(retried.snapshot.notifications.map((n) => n.type)).toEqual([
    'waitlist_skipped_conflict',
    'waitlist_promoted',
  ]);
});
