import type {
  Activity,
  CreateActivityInput,
  DemoUser,
  EnrollmentRecord,
  StoreSnapshot,
} from '@/types';

export const NOW = new Date(2026, 11, 9, 10).getTime();
export const MINUTE = 60 * 1000;

export const organizer: DemoUser = { id: 'organizer', name: '发起者' };
export const first: DemoUser = { id: 'first', name: '同学甲' };
export const second: DemoUser = { id: 'second', name: '同学乙' };
export const third: DemoUser = { id: 'third', name: '同学丙' };
export const fourth: DemoUser = { id: 'fourth', name: '同学丁' };

export function activityInput(
  patch: Partial<CreateActivityInput> = {},
): CreateActivityInput {
  return {
    title: '校园讲坛',
    category: 'lecture',
    description: '交流读书心得。',
    coverUrl: '/covers/lecture.svg',
    coverAlt: '讲座插图',
    location: '图书馆',
    startTime: NOW + 120 * MINUTE,
    endTime: NOW + 180 * MINUTE,
    capacity: 1,
    waitlistLimit: 2,
    ...patch,
  };
}

export function activity(id: string, patch: Partial<Activity> = {}): Activity {
  return {
    ...activityInput(),
    id,
    organizerId: organizer.id,
    organizerName: organizer.name,
    status: 'open',
    createdAt: NOW - 10 * MINUTE,
    ...patch,
  };
}

export function enrollment(
  target: Activity,
  user: DemoUser,
  status: EnrollmentRecord['status'] = 'enrolled',
  createdAt = NOW - MINUTE,
): EnrollmentRecord {
  return {
    id: `enrollment-${target.id}-${user.id}`,
    activityId: target.id,
    userId: user.id,
    userName: user.name,
    status,
    createdAt,
    updatedAt: createdAt,
  };
}

export function store(
  activities: Activity[] = [],
  enrollments: EnrollmentRecord[] = [],
): StoreSnapshot {
  return { activities, enrollments, notifications: [] };
}
