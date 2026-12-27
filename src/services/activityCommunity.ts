import type { PublicActivity } from '@/types/publicActivity';

export interface Announcement {
  body: string;
  updatedAt: number;
}
export interface Question {
  id: string;
  author: string;
  body: string;
  createdAt: number;
  mine: boolean;
  answer?: { body: string; createdAt: number };
}
export interface Discussion {
  organizer: boolean;
  questions: Question[];
}
export type QuestionAction =
  | { type: 'ask'; body: string }
  | { type: 'answer'; questionId: string; body: string }
  | { type: 'delete'; questionId: string };
export interface Rating {
  stars: number;
  comment: string;
}
export interface Access {
  activityId: string;
  accountId: string;
  now: number;
  enrolled: boolean;
  attended: boolean;
  allowed: boolean;
}
export interface Photo {
  id: string;
  description: string;
}
export type Read<T> = (signal: AbortSignal) => Promise<T>;
export type Write<T, R> = (
  input: T,
  requestId: string,
  signal: AbortSignal,
) => Promise<R>;

// 视图使用按场次和登录会话绑定的服务。A4 接入时在此转换响应，不把客户端身份当作授权依据。
export interface CommunitySource {
  announcement?: Read<Announcement | null>;
  discussion?: {
    list: Read<Discussion>;
    send: Write<QuestionAction, Discussion>;
  };
  recap?: {
    access: Read<Access>;
    photos: Read<Photo[]>;
    photo: (id: string, signal: AbortSignal) => Promise<Blob>;
    mine: Read<Rating | null>;
    rate: Write<Rating, Rating>;
  };
}
export const communityApi: {
  open?: (activityId: string, viewer: string | null) => CommunitySource;
} = {};

export type CommunityActivity = Pick<
  PublicActivity,
  'id' | 'checkInEnabled' | 'status' | 'endTime'
>;
export function accessMessage(
  a: CommunityActivity,
  viewer: string,
  access: Access,
) {
  if (a.status === 'cancelled') return '活动已取消，不开放回顾。';
  if (
    access.accountId !== viewer ||
    access.activityId !== a.id ||
    !Number.isFinite(access.now)
  )
    return '无法核对当前账号或活动。';
  if (access.now < a.endTime) return '活动结束后开放回顾。';
  if (access.enrolled !== true) return '仅本场正式报名者可参与回顾。';
  if (a.checkInEnabled && access.attended !== true)
    return '本场回顾仅向有效签到的参加者开放。';
  if (access.allowed !== true) return '当前账号没有本场回顾权限。';
  return null;
}
