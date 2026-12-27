import { test, expect } from 'vitest';
import {
  day,
  week,
  monday,
  weeklyItems,
  focusItem,
  parseSchedule,
} from '@/domain/participantWeek';
import { isAgenda, isInbox, type Slot } from '@/services/memberApi';
import { safeDestination } from '@/services/accountApi';

const start = Date.parse('2029-01-01T00:00:00+08:00');
const item: Slot = {
  id: 'match',
  enrollmentId: 'join1',
  title: '音乐会',
  startTime: start,
  endTime: start + 3600000,
  location: '南校区',
  checkInEnabled: true,
  status: 'enrolled',
  checkedInAt: null,
  position: null,
  cancelReason: null,
};
const place = {
  startTime: start,
  endTime: start + 3600000,
  location: '南校区',
};
const notice = {
  id: 'b'.repeat(64),
  activityId: item.id,
  kind: 'activity_changed',
  message: '改期',
  createdAt: start,
  read: false,
  readAt: null,
  before: place,
  after: { ...place, location: '东校区' },
};
test('接续徐楠 B2 周日跨年与周一零点，半开区间覆盖跨日跨周', () => {
  expect(monday(start - 1)).toBe(start - week);
  expect(monday(start)).toBe(start);
  const spanning = { ...item, startTime: start - day, endTime: start + day };
  expect(
    weeklyItems([spanning], start - week, true, true)[6].entries,
  ).toHaveLength(1);
  expect(
    weeklyItems([spanning], start, true, true).map((x) => x.entries.length),
  ).toEqual([1, 0, 0, 0, 0, 0, 0]);
  expect(
    weeklyItems(
      [{ ...item, startTime: start - 1000, endTime: start }],
      start,
      true,
      true,
    ).flatMap((x) => x.entries),
  ).toEqual([]);
});
test('同场有效新报名优先，已退、清退不占用，候补与取消独立筛选', () => {
  const past: Slot = {
    ...item,
    status: 'withdrawn',
    enrollmentId: 'old',
    checkedInAt: start - day - 1,
  };
  const waiting: Slot = {
    ...item,
    id: 'queue',
    status: 'waitlisted',
    enrollmentId: 'next',
    position: 2,
  };
  const cancelled: Slot = {
    ...item,
    id: 'cancel',
    status: 'cancelled_by_activity',
    enrollmentId: 'stop',
    cancelReason: '雨天',
  };
  const expired: Slot = {
    ...waiting,
    position: null,
    status: 'waitlist_expired',
    id: 'other',
    enrollmentId: 'expired',
  };
  const items = [past, item, waiting, cancelled, expired];
  expect(isAgenda({ today: start - day, items })).toBe(true);
  expect(focusItem(items, item.id)).toEqual(item);
  expect(weeklyItems(items, start, false, false)[0].entries).toEqual([item]);
  expect(weeklyItems(items, start, false, true)[0].entries).toEqual([
    item,
    cancelled,
  ]);
  expect(weeklyItems(items, start, true, false)[0].entries).toEqual([
    item,
    waiting,
  ]);
});
test('日程拒绝错型、重复报名、非法时段、矛盾顺位、隐私字段', () => {
  expect(isAgenda({ today: start, items: [] })).toBe(true);
  for (const patch of [
    { startTime: NaN },
    { endTime: start },
    { location: ' ' },
    { status: 'none' },
    { position: 0 },
    { status: 'waitlisted', position: 6 },
    { cancelReason: 'xx' },
    { enrollmentId: 'a?b' },
    { checkInEnabled: false, checkedInAt: start - 1 },
    { checkinCode: 'unused' },
  ])
    expect(
      isAgenda({ today: start - day, items: [{ ...item, ...patch }] }),
    ).toBe(false);
  for (const rows of [
    [item, item],
    [item, { ...item, enrollmentId: 'again' }],
  ])
    expect(isAgenda({ today: start, items: rows })).toBe(false);
  expect(
    isAgenda({
      today: start,
      items: [{ ...item, status: 'waitlisted', position: 1 }],
    }),
  ).toBe(false);
});
test('通知核对五类、标识、前后字段、未读数、已读时间与多余内容', () => {
  const { before, after, ...common } = notice;
  const cancellation = {
    ...common,
    kind: 'activity_cancelled',
    cancelReason: '雨天',
  };
  const valid = (v: unknown) => isInbox({ items: [v], unreadCount: 1 });
  expect(valid(notice) && valid(cancellation)).toBe(true);
  for (const kind of [
    'waitlist_promoted',
    'waitlist_expired_1h',
    'waitlist_skipped_conflict',
  ])
    expect(valid({ ...common, kind })).toBe(true);
  for (const bad of [
    common,
    { ...notice, after: before },
    { ...notice, id: 'x' },
    { ...notice, read: true },
    { ...notice, readAt: start },
    { ...notice, actor: 'xx' },
    { ...cancellation, cancelReason: '' },
    { ...common, kind: 'unknown' },
    { ...notice, after: { ...after, extra: 1 } },
  ])
    expect(valid(bad)).toBe(false);
  expect(isInbox({ items: [notice, notice], unreadCount: 2 })).toBe(false);
  expect(isInbox({ items: [notice], unreadCount: 0 })).toBe(false);
  expect(
    isInbox({
      items: [{ ...notice, read: true, readAt: start }],
      unreadCount: 0,
    }),
  ).toBe(true);
});
test('只接受一个合法目标，限制回跳与周界', () => {
  for (const query of [
    '',
    '?week=' + start,
    '?view=inbox',
    '?activity=event-1',
  ]) {
    expect(safeDestination('/schedule' + query)).toBe('/schedule' + query);
    expect(parseSchedule(query).type).not.toBe('invalid');
  }
  for (const bad of [
    '?week=1',
    '?week=9999999999999999999',
    '?week=' + (start + 1),
    '?activity=../a',
    '?activity=a&activity=b',
    '?activity=a&view=inbox',
    '?view=inbox#x',
    '?view=x',
    '?next=//example.com',
  ]) {
    expect(parseSchedule(bad).type).toBe('invalid');
    expect(safeDestination('/schedule' + bad)).toBe('/me');
  }
});
