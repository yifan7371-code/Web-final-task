// @vitest-environment jsdom
import { test, expect, vi, afterEach } from 'vitest';
import {
  defaults,
  hallItems,
  loadFilters,
  recommendations,
  saveFilters,
  selectActivities,
  venueOf,
} from '@/pages/discovery/filters';
import type { PublicActivity } from '@/types/publicActivity';
import type { Choice } from '@/types/participation';
function activity(
  choice: Choice,
  options: Partial<PublicActivity> = {},
): PublicActivity {
  const startTime = Date.parse('2027-03-06T00:15:00+08:00');
  return {
    id: choice,
    title: '周六篮球',
    description: '欢迎参加',
    category: 'sports',
    location: '东区篮球场 2 号场',
    eligibility: 'AUTHENTICATED',
    coverVersion: 0,
    coverUrl: null,
    coverAlt: '篮球',
    checkInEnabled: false,
    status: 'open',
    startTime,
    endTime: startTime + 3600000,
    capacity: 10,
    waitlistLimit: 2,
    enrolled: 1,
    remaining: 9,
    waitlisted: 0,
    rev: 1,
    participation: {
      choice,
      position: null,
      cutoff: startTime - 3600000,
      waitlistOpen: true,
      status: choice === 'WITHDRAW' ? 'enrolled' : null,
    },
    ...options,
  };
}
afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});
test('大厅和地图按结束时间分组，往期按结束时间倒序，不参与推荐', () => {
  const now = Date.parse('2026-12-29T18:30:00+08:00');
  const event = (id: string, minutes: number) =>
    activity('LOGIN_REQUIRED', {
      id,
      eligibility: 'LOGIN_REQUIRED',
      startTime: now + minutes * 60_000,
      endTime: now + (minutes + 60) * 60_000,
    });
  const rows = [
    event('later', 100),
    event('yesterday', -1440),
    event('ending', -60),
    event('ongoing', 0),
    { ...event('cancelled', 1), status: 'cancelled' as const },
    event('third', 90),
    event('first', 10),
    event('second', 20),
  ];
  const items = hallItems(rows, now);
  const { eligible, results } = selectActivities(items, defaults, now);
  expect(eligible.map((a) => a.id)).toEqual([
    'ongoing',
    'first',
    'second',
    'third',
    'later',
  ]);
  expect(recommendations(results, now).map((a) => a.id)).toEqual([
    'first',
    'second',
    'third',
  ]);
  expect(recommendations(results, now + 90 * 60_000).map((a) => a.id)).toEqual([
    'later',
  ]);
  expect(recommendations(results, now + 100 * 60_000)).toEqual([]);
  expect(hallItems(rows, now, ['yesterday']).map((a) => a.id)).toEqual([
    'yesterday',
  ]);
  expect(hallItems(rows, now + 200 * 60_000)).toEqual([]);
  const past = hallItems(rows, now, undefined, 'past');
  expect(past.map((a) => a.id)).toEqual(['ending', 'yesterday']);
  expect(recommendations(past, now)).toEqual([]);
  const everything = hallItems(rows, now, undefined, 'all');
  expect(everything).toEqual([...items, ...past]);
  expect(recommendations(everything, now)).toEqual(recommendations(items, now));
  expect(hallItems(rows, now, ['yesterday', 'first'], 'current')).toEqual([
    rows[6],
  ]);
  expect(hallItems(rows, now, ['yesterday', 'first'], 'past')).toEqual([
    rows[1],
  ]);
  expect(
    selectActivities(past, { ...defaults, capacity: '有余位' }, now).results,
  ).toEqual([]);
});
test('已取消活动在任何时间范围和收藏中都不占用列表、场馆或地图计数', () => {
  const cancelled = activity('CANCELLED', {
    status: 'cancelled',
    title: '草坪露天电影夜',
    category: 'club',
    location: '中心草坪',
    enrolled: 0,
    remaining: 10,
  });
  const now = cancelled.startTime - 1000;
  const rows = [cancelled, activity('ENROLL')];
  const items = hallItems(rows, now, undefined, 'all');
  expect(items.map((a) => a.location)).toEqual(['东区篮球场 2 号场']);
  expect(hallItems(rows, now, [cancelled.id])).toEqual([]);
  expect(hallItems([cancelled], cancelled.endTime, undefined, 'past')).toEqual(
    [],
  );
  const filters = {
    ...defaults,
    keyword: '露天电影',
    category: cancelled.category,
    map: true,
    showConflict: true,
  };
  expect(selectActivities(items, filters, now)).toEqual({
    eligible: [],
    results: [],
    hidden: 0,
  });
});
test('有余位仍可能已报名或撞期，我可报名只接受服务端明确许可', () => {
  const rows = [
    activity('ENROLL'),
    activity('WITHDRAW'),
    activity('TIME_CONFLICT'),
    activity('CANCELLED', { status: 'cancelled' }),
    activity('STARTED'),
    activity('WAITLIST', { remaining: 0 }),
  ];
  const ids = (capacity: typeof defaults.capacity) =>
    selectActivities(
      rows,
      {
        ...defaults,
        capacity,
        showConflict: true,
      },
      rows[0].startTime - 1000,
    ).results.map((a) => a.id);
  expect(ids('全部名额')).not.toContain('CANCELLED');
  expect(ids('有余位')).toEqual([
    'ENROLL',
    'WITHDRAW',
    'TIME_CONFLICT',
    'STARTED',
  ]);
  expect(ids('我可报名')).toEqual(['ENROLL']);
  expect(ids('可候补')).toEqual(['WAITLIST']);
  expect(
    selectActivities(rows, defaults, rows[0].startTime - 1000).hidden,
  ).toBe(1);
});
test('东八区日期、场馆和关键词组合，未收录地址仍可选择', () => {
  const f = {
    ...defaults,
    date: '2027-03-06',
    venue: '东区篮球场',
    keyword: ' 篮球 ',
  };
  const row = activity('ENROLL');
  expect(selectActivities([row], f, row.startTime - 1000).results).toHaveLength(
    1,
  );
  expect(
    selectActivities([row], { ...f, date: '2027-03-05' }, row.startTime - 1000)
      .results,
  ).toEqual([]);
  expect(venueOf('湖畔见面点')).toBe('湖畔见面点');
});
test('返回大厅恢复本账号条件，其他账号隔离，存储故障回退到内存', () => {
  const saved = {
    ...defaults,
    keyword: '篮球',
    showConflict: true,
    map: true,
    period: 'past' as const,
  };
  expect(saveFilters('A', saved)).toBe(true);
  expect(loadFilters('B')).toEqual(defaults);
  sessionStorage.setItem(
    'discovery:B',
    JSON.stringify({
      ...defaults,
      period: 'old',
      bookmarkPeriod: undefined,
      keyword: '场馆',
    }),
  );
  expect(loadFilters('B')).toEqual({ ...defaults, keyword: '场馆' });
  expect(loadFilters('A')).toEqual(saved);
  sessionStorage.setItem('discovery:B', 'bad-json');
  expect(loadFilters('B')).toEqual(defaults);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('QuotaExceededError');
  });
  expect(saveFilters('A', defaults)).toBe(false);
});
