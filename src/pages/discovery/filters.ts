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
export type Filters = {
  keyword: string;
  date: string;
  category: PublicActivity['category'] | '';
  venue: string;
  capacity: Capacity;
  showConflict: boolean;
  map: boolean;
};
export const defaults: Filters = {
  keyword: '',
  date: '',
  category: '',
  venue: '',
  capacity: '全部名额',
  showConflict: false,
  map: false,
};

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

// 大厅、场馆选项和地图共用这一份列表。收藏保留已结束的活动，方便回看。
export function hallItems(
  rows: PublicActivity[],
  now: number,
  saved?: string[],
) {
  return rows
    .filter((a) => (saved ? saved.includes(a.id) : a.endTime > now))
    .sort((a, b) => a.startTime - b.startTime);
}

export function recommendations(results: PublicActivity[], now: number) {
  // 访客的报名状态始终是 LOGIN_REQUIRED，必须直接比较开场时间。
  return results
    .filter((a) => a.status === 'open' && a.startTime > now)
    .slice(0, 3);
}

function matchesCapacity(a: PublicActivity, mode: Capacity) {
  if (mode === '全部名额') return true;
  const { choice, status } = a.participation;
  if (a.status === 'cancelled') return false;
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
function matchesSearch(a: PublicActivity, filters: Filters) {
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
  return matchesCapacity(a, filters.capacity);
}
export function selectActivities(items: PublicActivity[], filters: Filters) {
  const matches = items.filter((a) => matchesSearch(a, filters));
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
