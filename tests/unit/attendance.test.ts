import { expect, test } from 'vitest';
import {
  boardState,
  ensureAction,
  official,
  outcome,
  snapshotBoard,
} from '@/pages/hosting/attendance';
import { isRoster } from '@/types/organizer';
import { shareCode } from '@/pages/hosting/shareCode';
import type { Snapshot } from '@/pages/hosting/Management';
import type { RosterEntry } from '@/types/organizer';

const start = Date.parse('2027-03-06T14:00:00+08:00'),
  end = start + 7200000;
const entries: RosterEntry[] = ['one', 'two', 'three', 'four'].map(
  (enrollmentId) => ({
    nickname: '同名',
    status: 'enrolled',
    enrollmentId,
    position: null,
    endedAs: null,
  }),
);
const snapshot: Snapshot = {
  activity: {
    title: '讲座',
    category: 'lecture',
    id: 'talk',
    startTime: start,
    endTime: end,
    rev: 3,
    location: '报告厅',
    description: '分享',
    capacity: 4,
    enrolled: 4,
    waitlisted: 1,
    waitlistLimit: 3,
    remaining: 0,
    status: 'open',
    coverAlt: '讲座',
    coverVersion: 0,
    coverUrl: null,
    checkInEnabled: true,
    eligibility: 'AUTHENTICATED',
    participation: {
      choice: 'WAITLIST',
      waitlistOpen: true,
      cutoff: start - 3600000,
      status: null,
      position: null,
    },
  },
  roster: {
    status: 'open',
    entries: [
      ...entries,
      {
        nickname: '同名',
        enrollmentId: 'five',
        status: 'waitlisted',
        position: 1,
        endedAs: null,
      },
      {
        nickname: '同名',
        enrollmentId: 'six',
        status: 'withdrawn',
        position: null,
        endedAs: 'enrolled',
      },
    ],
    rev: 3,
    activityId: 'talk',
    cancelReason: null,
  },
};

function desk() {
  const b = snapshotBoard(structuredClone(snapshot));
  b.roster.serverTime = start - 7200000;
  b.roster.checkinCode = null;
  for (const row of official(b)) row.checkedInAt = null;
  return b;
}
test('0007 名单可管理，但不能把未交付的签到数据当作零人到场', () => {
  expect(isRoster(snapshot.roster)).toBe(true);
  expect(boardState(snapshotBoard(snapshot), start)).toBe('unavailable');
  const b = desk();
  delete b.roster.entries[0].checkedInAt;
  expect(boardState(b)).toBe('unavailable');
});
test('六位码保留前导零，名单拒绝畸形签到时间、错码和未约定的私有字段', () => {
  const b = desk();
  b.roster.checkinCode = '002718';
  expect(isRoster(b.roster)).toBe(true);
  for (const code of [2718, 123456, 'bad', '1234567', '12 456', '123456\n'])
    expect(isRoster({ ...b.roster, checkinCode: code })).toBe(false);
  b.roster.entries[0].checkedInAt = NaN;
  expect(isRoster(b.roster)).toBe(false);
  expect(isRoster({ ...snapshot.roster, username: 'x' })).toBe(false);
});
test('取消、未启用和恰好结束均不能写；开场前可由发起人生成', () => {
  const b = desk();
  expect(boardState(b, end - 1)).toBe('open');
  expect(boardState(b, end)).toBe('ended');
  expect(() =>
    ensureAction(b, { method: 'generate', previous: null }),
  ).not.toThrow();
  b.activity.checkInEnabled = false;
  expect(boardState(b)).toBe('disabled');
  b.activity.status = 'cancelled';
  expect(boardState(b)).toBe('cancelled');
  expect(() =>
    ensureAction(b, { method: 'manual', enrollmentId: 'one' }),
  ).toThrow();
});
test('补签只认本场正式报名，不能按昵称误选候补与退出者', () => {
  const b = desk();
  expect(official(b)).toHaveLength(4);
  for (const enrollmentId of ['five', 'six', 'other'])
    expect(() => ensureAction(b, { method: 'manual', enrollmentId })).toThrow();
  expect(() =>
    ensureAction(b, { method: 'manual', enrollmentId: 'two' }),
  ).not.toThrow();
});
test('确认期间跨端更新码或到场记录，不能覆盖别人的新操作', () => {
  const b = desk();
  b.roster.checkinCode = '056789';
  expect(() =>
    ensureAction(b, { method: 'generate', previous: '001234' }),
  ).toThrow();
  const enrollmentId = 'one';
  const action = { method: 'manual', enrollmentId } as const;
  expect(outcome(b, action)).toContain('未确认');
  b.roster.entries[0].checkedInAt = start;
  expect(() => ensureAction(b, action)).toThrow();
  expect(outcome(b, action)).toContain('已确认到场');
  expect(() =>
    ensureAction(b, { method: 'revoke', enrollmentId, checkedInAt: start - 1 }),
  ).toThrow();
  expect(() =>
    ensureAction(b, { method: 'revoke', enrollmentId, checkedInAt: start }),
  ).not.toThrow();
});
test('海报只编码完整 URL，超长不截断，底图与定位图形完整', () => {
  const url = 'https://campus.test/activities/lecture';
  const qr = shareCode(url)!;
  expect(qr).toHaveLength(41);
  expect(qr.every((row) => row.every((n) => n === 0 || n === 1))).toBe(true);
  expect([...qr[1].slice(0, 7)]).toEqual([1, 0, 0, 0, 0, 0, 1]);
  expect(shareCode(url.padEnd(134, 'a'))).not.toBeNull();
  expect(shareCode(url.padEnd(135, 'a'))).toBeNull();
});
