// @vitest-environment jsdom
import { test, expect, vi, afterEach } from 'vitest';
import {
  defaults,
  loadFilters,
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
    selectActivities(rows, {
      ...defaults,
      capacity,
      showConflict: true,
    }).results.map((a) => a.id);
  expect(ids('有余位')).toEqual([
    'ENROLL',
    'WITHDRAW',
    'TIME_CONFLICT',
    'STARTED',
  ]);
  expect(ids('我可报名')).toEqual(['ENROLL']);
  expect(ids('可候补')).toEqual(['WAITLIST']);
  expect(selectActivities(rows, defaults).hidden).toBe(1);
});
test('东八区日期、场馆和关键词组合，未收录地址仍可选择', () => {
  const f = {
    ...defaults,
    date: '2027-03-06',
    venue: '东区篮球场',
    keyword: ' 篮球 ',
  };
  expect(selectActivities([activity('ENROLL')], f).results).toHaveLength(1);
  expect(
    selectActivities([activity('ENROLL')], { ...f, date: '2027-03-05' })
      .results,
  ).toEqual([]);
  expect(venueOf('湖畔见面点')).toBe('湖畔见面点');
});
test('返回大厅恢复本账号条件，其他账号隔离，存储故障回退到内存', () => {
  const saved = { ...defaults, keyword: '篮球', showConflict: true, map: true };
  expect(saveFilters('A', saved)).toBe(true);
  expect(loadFilters('B')).toEqual(defaults);
  expect(loadFilters('A')).toEqual(saved);
  sessionStorage.setItem('discovery:B', 'bad-json');
  expect(loadFilters('B')).toEqual(defaults);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('QuotaExceededError');
  });
  expect(saveFilters('A', defaults)).toBe(false);
});
