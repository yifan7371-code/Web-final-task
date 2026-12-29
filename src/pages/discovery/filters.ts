import { isActivityCategory } from '@/domain/validators';
import type { PublicActivity } from '@/types/publicActivity';
import { fieldTime } from '@/components/campus/helpers';

export const venues = [
  { name: '图书馆', x: 44, y: 38 },
  { name: '东区篮球场', x: 79, y: 29 },
  { name: '主教学楼', x: 50, y: 70 },
  { name: '实验楼', x: 18, y: 28 },
  { name: '西区篮球场', x: 17, y: 67 },
  { name: '创新工坊', x: 80, y: 76 },
];
export const slots = [
  '全部名额',
  '有余位',
  '我可报名',
  '可候补',
  '已满',
] as const;
type Capacity = (typeof slots)[number];
export const periods = ['current', 'past', 'all'] as const;
export type Period = (typeof periods)[number];
export const periodLabels: Record<Period, string> = {
  current: '即将开始和进行中',
  past: '已结束',
  all: '全部活动',
};
export type Filters = {
  period: Period;
  bookmarkPeriod: Period;
  keyword: string;
  date: string;
  category: PublicActivity['category'] | '';
  venue: string;
  capacity: Capacity;
  showConflict: boolean;
  map: boolean;
};
export const defaults: Filters = {
  period: 'current',
  bookmarkPeriod: 'all',
  keyword: '',
  date: '',
  category: '',
  venue: '',
  capacity: '全部名额',
  showConflict: false,
  map: false,
};

function readPeriod(value: unknown, fallback: Period) {
  return periods.find((p) => p === value) ?? fallback;
}

export function loadFilters(id: string): Filters {
  try {
    const v = JSON.parse(sessionStorage.getItem('discovery:' + id) ?? 'null');
    if (
      !v ||
      !slots.includes(v.capacity) ||
      typeof v.keyword !== 'string' ||
      typeof v.venue !== 'string'
    )
      return defaults;
    return {
      period: readPeriod(v.period, defaults.period),
      bookmarkPeriod: readPeriod(v.bookmarkPeriod, defaults.bookmarkPeriod),
      keyword: v.keyword.slice(0, 100),
      date: /^\d{4}-\d\d-\d\d$/.test(v.date) ? v.date : '',
      category: isActivityCategory(v.category) ? v.category : '',
      venue: v.venue,
      capacity: v.capacity,
      showConflict: v.showConflict === true,
      map: v.map === true,
    };
  } catch {
    return defaults;
  }
}
export function saveFilters(id: string, value: Filters) {
  // 搜索条件仅在当前标签保留，不存个人票、名单或服务端活动副本。
  try {
    sessionStorage.setItem('discovery:' + id, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
export function venueOf(location: string) {
  return venues.find((v) => location.includes(v.name))?.name ?? location;
}

// 列表、场馆、地图和收藏先排除已取消的活动，再按时间分组。
export function hallItems(
  rows: PublicActivity[],
  now: number,
  saved?: string[],
  period: Period = saved ? defaults.bookmarkPeriod : defaults.period,
) {
  const favorites = new Set(saved);
  const current: PublicActivity[] = [];
  const past: PublicActivity[] = [];
  for (const a of rows) {
    if (a.status !== 'open' || (saved && !favorites.has(a.id))) continue;
    if (a.endTime <= now) {
      if (period !== 'current') past.push(a);
    } else if (period !== 'past') current.push(a);
  }
  current.sort((a, b) => a.startTime - b.startTime);
  past.sort((a, b) => b.endTime - a.endTime);
  return current.concat(past);
}

export function recommendations(results: PublicActivity[], now: number) {
  // 访客的报名状态始终是 LOGIN_REQUIRED，必须直接比较开场时间。
  return results
    .filter((a) => a.status === 'open' && a.startTime > now)
    .slice(0, 3);
}

function matchesCapacity(a: PublicActivity, mode: Capacity, now: number) {
  if (a.status !== 'open') return false;
  if (mode === '全部名额') return true;
  const { choice, status } = a.participation;
  if (a.endTime <= now) return false;
  if (mode === '有余位') return a.remaining > 0;
  if (choice === 'STARTED') return false;
  switch (mode) {
    case '我可报名':
      return choice === 'ENROLL' && !status;
    case '可候补':
      return choice === 'WAITLIST';
    case '已满':
      return a.remaining === 0;
  }
}
function matchesSearch(a: PublicActivity, filters: Filters, now: number) {
  const q = filters.keyword.trim().toLowerCase();
  if (
    q &&
    ![a.title, a.location, a.description].some((v) =>
      v.toLowerCase().includes(q),
    )
  )
    return false;
  if (filters.category && a.category !== filters.category) return false;
  if (filters.date && fieldTime(a.startTime).slice(0, 10) !== filters.date)
    return false;
  return matchesCapacity(a, filters.capacity, now);
}
export function selectActivities(
  items: PublicActivity[],
  filters: Filters,
  now: number,
) {
  const matches = items.filter((a) => matchesSearch(a, filters, now));
  const eligible = matches.filter(
    (a) => filters.showConflict || a.participation.choice !== 'TIME_CONFLICT',
  );
  const sameVenue = (a: PublicActivity) =>
    !filters.venue || venueOf(a.location) === filters.venue;
  const results = eligible.filter(sameVenue);
  return {
    eligible,
    results,
    hidden: matches.filter(sameVenue).length - results.length,
  };
}

export function capacityText(a: PublicActivity, now: number) {
  if (a.status === 'cancelled') return '报名已停止';
  if (a.endTime <= now) return '活动已结束';
  if (a.startTime <= now || a.participation.choice === 'STARTED')
    return '报名已截止';
  return '余位 ' + a.remaining;
}
