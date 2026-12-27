import { expect, test } from 'vitest';
import {
  managementCommand,
  isManagementReceipt,
  isRoster,
} from '@/types/organizer';

const edit = {
  operation: 'edit',
  expectedRev: 1,
  requestId: 'one',
  location: '球场',
};
const stop = {
  operation: 'cancel',
  expectedRev: 2,
  requestId: 'two',
  reason: '维护',
  confirmed: true,
};
const first = {
  enrollmentId: 'first',
  nickname: '同学',
  status: 'enrolled',
  position: null,
  endedAs: null,
};
const second = {
  ...first,
  enrollmentId: 'second',
  status: 'waitlisted',
  position: 1,
};
const roster = {
  activityId: 'a',
  rev: 3,
  status: 'open',
  cancelReason: null,
  entries: [first, second],
};

test('规范化编辑字段，额外身份、签到、版本和不可见内容不可提交', () => {
  expect(managementCommand({ ...edit, location: ' 球场 ' })).toEqual(edit);
  for (const changes of [
    { location: '\u2800' },
    { checkInEnabled: false },
    { organizerId: 'a' },
    { rev: 3 },
    { expectedRev: 1.1 },
    { startTime: 30, endTime: 29 },
    { waitlistLimit: 6 },
    { capacity: '2' },
  ])
    expect(managementCommand({ ...edit, ...changes })).toBeNull();
});

test('取消须有原因和明确确认，不能夹带编辑字段', () => {
  expect(managementCommand(stop)).toEqual(stop);
  for (const invalid of [
    { confirmed: 1 },
    { confirmed: false },
    { reason: '\u3164' },
    { location: '新场馆' },
  ])
    expect(managementCommand({ ...stop, ...invalid })).toBeNull();
});

test('名单可区分重名，拒绝重复报名编号、错误顺位、个人字段及取消后继续占位', () => {
  expect(isRoster(roster)).toBe(true);
  for (const entry of [
    { ...second, position: 2 },
    { ...second, position: 0 },
    { ...second, enrollmentId: 'first' },
    { ...second, requestId: 'unsafe' },
    { ...second, nickname: '\u3164' },
  ])
    expect(isRoster({ ...roster, entries: [first, entry] })).toBe(false);
  const closed = { ...roster, status: 'cancelled', cancelReason: '下雨' };
  expect(isRoster(closed)).toBe(false);
  expect(
    isRoster({
      ...closed,
      entries: [
        { ...first, status: 'cancelled_by_activity', endedAs: 'enrolled' },
      ],
    }),
  ).toBe(true);
});

test('本场取消产生的历史只能出现在已取消的名单', () => {
  for (const endedAs of ['enrolled', 'waitlisted', null]) {
    const entries = [{ ...first, status: 'cancelled_by_activity', endedAs }];
    expect(isRoster({ ...roster, entries })).toBe(false);
    expect(
      isRoster({
        ...roster,
        status: 'cancelled',
        cancelReason: '下雨',
        entries,
      }),
    ).toBe(true);
  }
});

test('保留主动退出和清退历史，旧行未记录退出前的身份也能读', () => {
  const old = {
    enrollmentId: 'old',
    nickname: '同学',
    position: null,
    status: 'withdrawn',
  };
  for (const prior of [
    old,
    { ...old, endedAs: null },
    { ...old, endedAs: 'waitlisted' },
  ]) {
    const entries = [
      first,
      second,
      prior,
      {
        ...first,
        enrollmentId: 'expired',
        status: 'waitlist_expired',
        endedAs: null,
      },
    ];
    expect(isRoster({ ...roster, entries })).toBe(true);
  }
  expect(
    isRoster({ ...roster, entries: [{ ...old, status: 'enrolled' }] }),
  ).toBe(false);
  expect(isRoster({ ...roster, entries: [{ ...old, secret: 'extra' }] })).toBe(
    false,
  );
});

test('回执操作与最终状态匹配，排除私有字段', () => {
  const saved = {
    activityId: 'a',
    operation: 'edit',
    status: 'open',
    rev: 2,
    requestId: 'one',
    checkInEnabled: false,
  };
  expect(isManagementReceipt(saved)).toBe(true);
  expect(isManagementReceipt({ ...saved, operation: 'cancel' })).toBe(false);
  expect(isManagementReceipt({ ...saved, checkInEnabled: 0 })).toBe(false);
  expect(isManagementReceipt({ ...saved, entries: [] })).toBe(false);
});
