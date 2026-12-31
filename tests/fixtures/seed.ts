import type {
  Activity,
  CreateActivityInput,
  DemoUser,
  EnrollmentRecord,
  StoreSnapshot,
} from '@/types';

const MINUTE_MS = 60 * 1000;

export const DEMO_USERS = [
  { id: 'liu-yifan', name: '柳一帆' },
  { id: 'xu-nan', name: '徐楠' },
  { id: 'chen-yue', name: '陈悦' },
  { id: 'lin-zihan', name: '林子涵' },
] as const satisfies readonly DemoUser[];

const [liu, xu, chen, lin] = DEMO_USERS;

type SeedActivity = Omit<
  CreateActivityInput,
  'coverUrl' | 'coverAlt' | 'startTime' | 'endTime'
> & {
  id: string;
  organizer: DemoUser;
  startsInMinutes: number;
  durationMinutes: number;
};

const seedActivities: SeedActivity[] = [
  {
    id: 'activity-lecture',
    title: '校园讲坛：阅读与写作',
    category: 'lecture',
    description: '交流通识阅读方法，并一起练习写作提纲。',
    location: '图书馆报告厅',
    organizer: xu,
    startsInMinutes: 120,
    durationMinutes: 90,
    capacity: 8,
    waitlistLimit: 2,
  },
  {
    id: 'activity-sports',
    title: '篮球基础训练',
    category: 'sports',
    description: '体育社团带练基本运球与投篮动作。',
    location: '西区篮球场',
    organizer: lin,
    startsInMinutes: 180,
    durationMinutes: 90,
    capacity: 12,
    waitlistLimit: 2,
  },
  {
    id: 'activity-club',
    title: '摄影社漫游校园',
    category: 'club',
    description: '沿校园步道练习构图，结束后互评照片。',
    location: '主教学楼南门',
    organizer: liu,
    startsInMinutes: 360,
    durationMinutes: 75,
    capacity: 1,
    waitlistLimit: 3,
  },
  {
    id: 'activity-volunteer',
    title: '图书馆志愿服务',
    category: 'volunteer',
    description: '协助整理阅览区书籍并核对分类。',
    location: '图书馆一楼服务台',
    organizer: xu,
    startsInMinutes: 1440,
    durationMinutes: 60,
    capacity: 1,
    waitlistLimit: 1,
  },
  {
    id: 'activity-tech',
    title: 'Web 可访问性分享',
    category: 'tech',
    description: '演示如何用键盘操作网页并检查语义结构。',
    location: '实验楼 302',
    organizer: liu,
    startsInMinutes: 75,
    durationMinutes: 45,
    capacity: 1,
    waitlistLimit: 2,
  },
  {
    id: 'activity-workshop',
    title: '校园地图采集工作坊',
    category: 'tech',
    description: '分组记录校园路线并制作简易地图。',
    location: '创新工坊',
    organizer: chen,
    startsInMinutes: 2880,
    durationMinutes: 90,
    capacity: 16,
    waitlistLimit: 3,
  },
];

type SeedEnrollment = {
  activityId: string;
  user: DemoUser;
  status: Extract<EnrollmentRecord['status'], 'enrolled' | 'waitlisted'>;
};

const seedEnrollments: SeedEnrollment[] = [
  { activityId: 'activity-lecture', user: liu, status: 'enrolled' },
  { activityId: 'activity-club', user: xu, status: 'enrolled' },
  { activityId: 'activity-club', user: lin, status: 'waitlisted' },
  { activityId: 'activity-club', user: chen, status: 'waitlisted' },
  { activityId: 'activity-volunteer', user: lin, status: 'enrolled' },
  { activityId: 'activity-volunteer', user: chen, status: 'waitlisted' },
  { activityId: 'activity-tech', user: xu, status: 'enrolled' },
  { activityId: 'activity-tech', user: chen, status: 'waitlisted' },
];

export function createSeedSnapshot(now: number): StoreSnapshot {
  const activities = seedActivities.map<Activity>(
    ({ organizer, startsInMinutes, durationMinutes, ...fields }) => ({
      ...fields,
      coverUrl: `/covers/${fields.category}.svg`,
      coverAlt: `《${fields.title}》活动封面`,
      startTime: now + startsInMinutes * MINUTE_MS,
      endTime: now + (startsInMinutes + durationMinutes) * MINUTE_MS,
      organizerId: organizer.id,
      organizerName: organizer.name,
      status: 'open',
      createdAt: now - 30 * MINUTE_MS,
    }),
  );

  const enrollments = seedEnrollments.map<EnrollmentRecord>(
    ({ activityId, user, status }, index) => {
      const joinedAt = now - (seedEnrollments.length - index) * MINUTE_MS;
      return {
        id: `seed-enrollment-${index + 1}`,
        activityId,
        userId: user.id,
        userName: user.name,
        status,
        createdAt: joinedAt,
        updatedAt: joinedAt,
      };
    },
  );

  return { activities, enrollments, notifications: [] };
}
