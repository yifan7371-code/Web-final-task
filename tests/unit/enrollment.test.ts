import { describe, expect, test } from 'vitest';
import { findConflictingActivities } from '@/domain/conflict';
import {
  cancelActivity,
  createActivity,
  enrollOrWaitlist,
  sweepExpiredWaitlists,
  updateActivity,
  withdrawEnrollment,
} from '@/domain/enrollment';
import {
  activity,
  activityInput,
  enrollment,
  first,
  fourth,
  MINUTE,
  NOW,
  organizer,
  second,
  store,
  third,
} from './fixtures';

describe('报名和候补', () => {
  test('有名额时报名，保持输入快照和数组原样，重复报名被拒绝', () => {
    const target = activity('target');
    const before = store([target]);
    Object.freeze(before.enrollments);
    Object.freeze(before);
    const joined = enrollOrWaitlist(before, target.id, first, NOW);

    expect(joined.result).toMatchObject({
      ok: true,
      data: { status: 'enrolled', userId: first.id },
    });
    expect(joined.snapshot).not.toBe(before);
    expect(joined.snapshot.enrollments).not.toBe(before.enrollments);
    expect(before.enrollments).toEqual([]);
    expect(
      enrollOrWaitlist(joined.snapshot, target.id, first, NOW).result,
    ).toEqual({ ok: false, error: '您已报名该活动。' });
  });

  test('恰好 61 分钟且有候补位时允许入队，已候补者不能重复入队', () => {
    const target = activity('target', { startTime: NOW + 61 * MINUTE });
    const before = store([target], [enrollment(target, first)]);
    const queued = enrollOrWaitlist(before, target.id, second, NOW);

    expect(queued.result).toMatchObject({
      ok: true,
      data: { status: 'waitlisted', createdAt: NOW },
    });
    expect(
      enrollOrWaitlist(queued.snapshot, target.id, second, NOW).result,
    ).toEqual({ ok: false, error: '您已在候补队列中。' });
  });

  test('报名和候补均满时拒绝入队', () => {
    const target = activity('target', { waitlistLimit: 1 });
    const before = store(
      [target],
      [enrollment(target, first), enrollment(target, second, 'waitlisted')],
    );
    const joined = enrollOrWaitlist(before, target.id, third, NOW);

    expect(joined.result).toEqual({
      ok: false,
      error: '报名名额与候补名额均已满。',
    });
    expect(joined.snapshot).toBe(before);
  });

  test('和已报活动撞期时不允许报名或候补', () => {
    const booked = activity('booked');
    const target = activity('target');
    const available = store([booked, target], [enrollment(booked, first)]);
    const full = store(
      [booked, target],
      [enrollment(booked, first), enrollment(target, second)],
    );

    for (const snapshot of [available, full]) {
      expect(
        enrollOrWaitlist(snapshot, target.id, first, NOW).result,
      ).toMatchObject({
        ok: false,
        error: expect.stringContaining('时间冲突'),
      });
    }
  });

  test('已开始或已取消的活动不允许报名或退出', () => {
    const started = activity('started', { startTime: NOW });
    const cancelled = activity('cancelled', {
      status: 'cancelled',
      cancelReason: '改期',
    });
    const snapshot = store(
      [started, cancelled],
      [enrollment(started, first), enrollment(cancelled, first)],
    );

    for (const command of [enrollOrWaitlist, withdrawEnrollment]) {
      expect(command(snapshot, started.id, first, NOW).result).toEqual({
        ok: false,
        error: '活动已开始。',
      });
      expect(command(snapshot, cancelled.id, first, NOW).result).toEqual({
        ok: false,
        error: '活动已取消。',
      });
    }
  });
});

describe('候补清退和替补', () => {
  test.each([60, 59])(
    '满员活动在距开始 %i 分钟时拒绝新候补，并先清退在队的人',
    (minutes) => {
      const target = activity('target', { startTime: NOW + minutes * MINUTE });
      const before = store(
        [target],
        [enrollment(target, first), enrollment(target, second, 'waitlisted')],
      );
      const change = enrollOrWaitlist(before, target.id, third, NOW);

      expect(change.result).toMatchObject({
        ok: false,
        error: expect.stringContaining('候补已关闭'),
      });
      expect(change.snapshot.enrollments[1].status).toBe('waitlist_expired');
      expect(change.snapshot.notifications).toMatchObject([
        { type: 'waitlist_expired_1h', userId: second.id },
      ]);
      expect(before.enrollments[1].status).toBe('waitlisted');
    },
  );

  test('从 61 分钟推进到 60 分钟只清退有效活动中的候补，连续扫描不会重复通知', () => {
    const target = activity('target', { startTime: NOW + 61 * MINUTE });
    const cancelled = activity('cancelled', {
      status: 'cancelled',
      cancelReason: '改期',
      startTime: NOW,
    });
    const started = activity('started', { startTime: NOW });
    const snapshot = store(
      [target, cancelled, started],
      [
        enrollment(target, first),
        enrollment(target, second, 'waitlisted'),
        enrollment(target, third, 'waitlisted'),
        enrollment(cancelled, fourth, 'waitlisted'),
        enrollment(started, fourth, 'waitlisted'),
      ],
    );
    const beforeCutoff = sweepExpiredWaitlists(snapshot, NOW);
    expect(beforeCutoff.enrollments.map(({ status }) => status)).toEqual([
      'enrolled',
      'waitlisted',
      'waitlisted',
      'waitlisted',
      'waitlist_expired',
    ]);

    const atCutoff = sweepExpiredWaitlists(beforeCutoff, NOW + MINUTE);
    expect(atCutoff.enrollments.map(({ status }) => status)).toEqual([
      'enrolled',
      'waitlist_expired',
      'waitlist_expired',
      'waitlisted',
      'waitlist_expired',
    ]);
    expect(atCutoff.notifications.map(({ userId }) => userId)).toEqual([
      fourth.id,
      second.id,
      third.id,
    ]);
    expect(sweepExpiredWaitlists(atCutoff, NOW + MINUTE)).toBe(atCutoff);
    expect(sweepExpiredWaitlists(atCutoff, NOW + 2 * MINUTE)).toBe(atCutoff);
  });

  test('距开场 61 分钟退出报名，按入队时间替补并通知', () => {
    const target = activity('target', { startTime: NOW + 61 * MINUTE });
    const registered = enrollment(target, first);
    const earliest = enrollment(target, second, 'waitlisted', NOW - 2 * MINUTE);
    const later = enrollment(target, third, 'waitlisted');
    const before = store([target], [registered, later, earliest]);
    for (const record of before.enrollments) Object.freeze(record);
    Object.freeze(before.enrollments);
    const change = withdrawEnrollment(before, target.id, first, NOW);

    expect(change.result).toMatchObject({
      ok: true,
      data: { status: 'withdrawn' },
    });
    expect(change.snapshot.enrollments).toMatchObject([
      { userId: first.id, status: 'withdrawn' },
      { userId: third.id, status: 'waitlisted' },
      {
        userId: second.id,
        status: 'enrolled',
        createdAt: earliest.createdAt,
        updatedAt: NOW,
      },
    ]);
    expect(change.snapshot.notifications).toMatchObject([
      { userId: second.id, type: 'waitlist_promoted' },
    ]);
    expect(earliest.status).toBe('waitlisted');
    expect(registered.status).toBe('enrolled');
  });

  test('队首撞期时保留其候补记录，并替补第二位', () => {
    const target = activity('target');
    const booked = activity('booked');
    const snapshot = store(
      [target, booked],
      [
        enrollment(target, first),
        enrollment(target, second, 'waitlisted', NOW - 2 * MINUTE),
        enrollment(target, third, 'waitlisted'),
        enrollment(booked, second),
      ],
    );
    const change = withdrawEnrollment(snapshot, target.id, first, NOW);

    expect(change.snapshot.enrollments).toMatchObject([
      { userId: first.id, status: 'withdrawn' },
      { userId: second.id, status: 'waitlisted' },
      { userId: third.id, status: 'enrolled' },
      { userId: second.id, status: 'enrolled' },
    ]);
    expect(change.snapshot.notifications).toMatchObject([
      { userId: second.id, type: 'waitlist_skipped_conflict' },
      { userId: third.id, type: 'waitlist_promoted' },
    ]);
  });

  test.each([60, 59])('距开场 %i 分钟退出报名时先清退候补', (minutes) => {
    const target = activity('target', { startTime: NOW + minutes * MINUTE });
    const snapshot = store(
      [target],
      [enrollment(target, first), enrollment(target, second, 'waitlisted')],
    );
    const change = withdrawEnrollment(snapshot, target.id, first, NOW);
    expect(change.result).toMatchObject({
      ok: true,
      data: { status: 'withdrawn' },
    });
    expect(change.snapshot.enrollments.map(({ status }) => status)).toEqual([
      'withdrawn',
      'waitlist_expired',
    ]);
    expect(change.snapshot.notifications).toMatchObject([
      { userId: second.id, type: 'waitlist_expired_1h', createdAt: NOW },
    ]);
  });

  test('距开场 59 分钟时本人尝试退出候补，记录仍由系统清退', () => {
    const target = activity('target', { startTime: NOW + 59 * MINUTE });
    const snapshot = store(
      [target],
      [enrollment(target, first), enrollment(target, second, 'waitlisted')],
    );

    const change = withdrawEnrollment(snapshot, target.id, second, NOW);
    expect(change.result).toMatchObject({ ok: false });
    expect(change.snapshot.enrollments.map(({ status }) => status)).toEqual([
      'enrolled',
      'waitlist_expired',
    ]);
    expect(change.snapshot.notifications).toMatchObject([
      { userId: second.id, type: 'waitlist_expired_1h' },
    ]);
  });

  test('主动取消候补只退出本人队列记录', () => {
    const target = activity('target');
    const snapshot = store(
      [target],
      [
        enrollment(target, first),
        enrollment(target, second, 'waitlisted'),
        enrollment(target, third, 'waitlisted'),
      ],
    );
    const change = withdrawEnrollment(snapshot, target.id, second, NOW);

    expect(change.snapshot.enrollments.map(({ status }) => status)).toEqual([
      'enrolled',
      'withdrawn',
      'waitlisted',
    ]);
    expect(change.snapshot.notifications).toEqual([]);
  });
});

describe('活动管理', () => {
  test('创建时保存发起人和传入时间，编号与已有活动不同', () => {
    const snapshot = store([activity('activity-2')]);
    const change = createActivity(snapshot, activityInput(), organizer, NOW);
    expect(change.result).toMatchObject({
      ok: true,
      data: {
        id: 'activity-3',
        organizerId: organizer.id,
        status: 'open',
        createdAt: NOW,
      },
    });
    expect(snapshot.activities).toHaveLength(1);
  });

  test('编辑校验权限、未开始状态、容量及修改后的完整表单', () => {
    const target = activity('target', { capacity: 2 });
    const snapshot = store(
      [target],
      [enrollment(target, first), enrollment(target, second)],
    );
    expect(
      updateActivity(snapshot, target.id, { capacity: 1 }, organizer, NOW)
        .result,
    ).toMatchObject({
      ok: false,
      error: expect.stringContaining('当前已报名人数'),
    });
    expect(
      updateActivity(snapshot, target.id, { title: '新标题' }, first, NOW)
        .result,
    ).toMatchObject({ ok: false, error: expect.stringContaining('发起者') });
    expect(
      updateActivity(
        snapshot,
        target.id,
        { title: '新标题' },
        organizer,
        target.startTime,
      ).result,
    ).toEqual({ ok: false, error: '活动已开始。' });
    expect(
      updateActivity(
        snapshot,
        target.id,
        { endTime: target.startTime },
        organizer,
        NOW,
      ).result,
    ).toMatchObject({ ok: false, error: expect.stringContaining('结束时间') });
    const patch = {
      title: '新标题',
      capacity: 3,
      organizerId: first.id,
      status: 'cancelled',
    };
    expect(
      updateActivity(snapshot, target.id, patch, organizer, NOW).result,
    ).toMatchObject({
      ok: true,
      data: {
        title: '新标题',
        capacity: 3,
        organizerId: organizer.id,
        status: 'open',
      },
    });
  });

  test('编辑未开始的活动时，不能把开始时间改到当前或过去', () => {
    const target = activity('target');
    const snapshot = store([target]);

    for (const startTime of [NOW - MINUTE, NOW]) {
      const change = updateActivity(
        snapshot,
        target.id,
        { startTime },
        organizer,
        NOW,
      );
      expect(change.result).toMatchObject({
        ok: false,
        error: expect.stringContaining('开始时间'),
      });
      expect(change.snapshot).toBe(snapshot);
    }
  });

  test('编辑候补上限时，允许等于当前候补人数，拒绝更小的值', () => {
    const target = activity('target', { waitlistLimit: 3 });
    const snapshot = store(
      [target],
      [
        enrollment(target, first),
        enrollment(target, second, 'waitlisted'),
        enrollment(target, third, 'waitlisted'),
        enrollment(target, fourth, 'withdrawn'),
      ],
    );

    const rejected = updateActivity(
      snapshot,
      target.id,
      { waitlistLimit: 1 },
      organizer,
      NOW,
    );
    expect(rejected.result).toMatchObject({
      ok: false,
      error: expect.stringContaining('当前候补人数'),
    });
    expect(rejected.snapshot).toBe(snapshot);
    expect(
      updateActivity(snapshot, target.id, { waitlistLimit: 2 }, organizer, NOW)
        .result,
    ).toMatchObject({ ok: true, data: { waitlistLimit: 2 } });
  });

  test('取消要求发起者和非空原因，并释放冲突时段及通知报名者和候补者', () => {
    const target = activity('target');
    const alternative = activity('alternative');
    const snapshot = store(
      [target, alternative],
      [
        enrollment(target, first),
        enrollment(target, second, 'waitlisted'),
        enrollment(target, third, 'withdrawn'),
      ],
    );
    expect(findConflictingActivities(snapshot, first.id, alternative)).toEqual([
      target,
    ]);
    expect(
      cancelActivity(snapshot, target.id, '改期', second, NOW).result,
    ).toMatchObject({ ok: false, error: expect.stringContaining('发起者') });
    expect(
      cancelActivity(snapshot, target.id, ' \t', organizer, NOW).result,
    ).toEqual({ ok: false, error: '取消原因不能为空。' });
    expect(
      cancelActivity(snapshot, target.id, '改期', organizer, target.startTime)
        .result,
    ).toEqual({ ok: false, error: '活动已开始。' });

    const reason = '报告厅临时关闭';
    const change = cancelActivity(snapshot, target.id, reason, organizer, NOW);
    expect(change.result).toMatchObject({
      ok: true,
      data: { status: 'cancelled', cancelReason: reason },
    });
    expect(change.snapshot.enrollments.map(({ status }) => status)).toEqual([
      'cancelled_by_activity',
      'cancelled_by_activity',
      'withdrawn',
    ]);
    expect(change.snapshot.notifications).toMatchObject([
      {
        userId: first.id,
        type: 'activity_cancelled',
        message: expect.stringContaining(reason),
      },
      {
        userId: second.id,
        type: 'activity_cancelled',
        message: expect.stringContaining(reason),
      },
    ]);
    expect(
      findConflictingActivities(change.snapshot, first.id, alternative),
    ).toEqual([]);
    expect(
      enrollOrWaitlist(change.snapshot, alternative.id, first, NOW).result,
    ).toMatchObject({ ok: true, data: { status: 'enrolled' } });
    expect(
      cancelActivity(change.snapshot, target.id, reason, organizer, NOW)
        .snapshot,
    ).toBe(change.snapshot);
    expect(
      updateActivity(
        change.snapshot,
        target.id,
        { title: '新标题' },
        organizer,
        NOW,
      ).result,
    ).toEqual({ ok: false, error: '活动已取消。' });
    expect(snapshot.activities[0].status).toBe('open');
  });
});
