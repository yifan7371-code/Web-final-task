import { expect, test } from 'vitest';
import {
  attendanceRate,
  isSummary,
  windowOf,
  ticketValue,
  ensureAction,
  type Board,
} from '@/pages/hosting/attendance';
import { photoList } from '@/pages/hosting/reviewApi';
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
const checkIns = entries
  .slice(0, 3)
  .map((e) => ({
    checkInId: 'c' + e.enrollmentId,
    enrollmentId: e.enrollmentId,
    method: 'scan' as const,
    checkedInAt: start,
  }));
const summary = {
  activityId: 'talk',
  serverTime: end,
  enrolled: 4,
  feedbackCount: 2,
  averageRating: 4.5,
  checkIns,
};

test('只计算本场有效正式名单，不可混入退出、候补、重复登记或未到者的评价', () => {
  expect(isSummary(summary, snapshot)).toBe(true);
  expect(attendanceRate(3, 4)).toBe('75%');
  expect(attendanceRate(0, 0)).toBe('暂无数据');
  for (const invalid of [
    { activityId: 'elsewhere' },
    { enrolled: 6 },
    { feedbackCount: 4 },
    { averageRating: 6 },
    { feedbackCount: 0 },
    { checkIns: [...checkIns, checkIns[0]] },
    { checkIns: [{ ...checkIns[0], checkedInAt: end }] },
    ...['five', 'six', 'not-on-the-list'].map((enrollmentId) => ({
      checkIns: [
        ...checkIns,
        { ...checkIns[0], checkInId: 'fresh', enrollmentId },
      ],
    })),
  ])
    expect(isSummary({ ...summary, ...invalid }, snapshot)).toBe(false);
});
test('无需签到时不接收出勤指标，按正式人数检查反馈', () => {
  const ball = {
    ...snapshot,
    activity: { ...snapshot.activity, checkInEnabled: false },
  };
  const noScan = {
    activityId: 'talk',
    serverTime: end,
    enrolled: 4,
    feedbackCount: 4,
    averageRating: 4,
  };
  expect(isSummary(noScan, ball)).toBe(true);
  expect(isSummary({ ...noScan, checkIns: [] }, ball)).toBe(false);
  expect(windowOf(ball.activity, start)).toBe('disabled');
});
test('13:29 未开放、13:30 开放、16:00 结束，取消优先', () => {
  const a = snapshot.activity;
  expect(windowOf(a, start - 31 * 60000)).toBe('early');
  expect(windowOf(a, start - 30 * 60000)).toBe('open');
  expect(windowOf(a, end - 1)).toBe('open');
  expect(windowOf(a, end)).toBe('ended');
  expect(windowOf({ ...a, status: 'cancelled' }, start)).toBe('cancelled');
});
test('分享链接不能当作票，手动登记和撤销只能绑定本场正式报名编号', () => {
  const board: Board = {
    ...snapshot,
    summary: { ...summary, serverTime: start },
    loadedAt: performance.now(),
  };
  expect(() => ticketValue('https://campus.test/activities/talk')).toThrow(
    '活动链接',
  );
  expect(() =>
    ensureAction(board, { method: 'manual', enrollmentId: 'five' }),
  ).toThrow('正式名单');
  expect(() =>
    ensureAction(board, {
      method: 'revoke',
      enrollmentId: 'two',
      checkInId: 'cone',
    }),
  ).toThrow('已发生变化');
  expect(() =>
    ensureAction(board, {
      method: 'revoke',
      enrollmentId: 'one',
      checkInId: 'cone',
    }),
  ).not.toThrow();
});
test('照片地址必须匹配当前场次、槽位和照片版本，拒绝外站与重复记录', () => {
  const photo = {
    photoId: 'p1',
    slot: 1,
    url: '/api/activities/talk/photos/1?v=p1',
    uploadId: 'a1',
  };
  expect(photoList('talk', [photo])).toBe(true);
  expect(photoList('ball', [photo])).toBe(false);
  expect(photoList('talk', [photo, photo])).toBe(false);
  expect(photoList('talk', [{ ...photo, url: 'https://other.example/' }])).toBe(
    false,
  );
});
