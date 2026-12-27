import { accountApi } from './accountApi';
import { getActivities, ApiError } from './httpApi';

export interface Place {
  startTime: number;
  endTime: number;
  location: string;
}
export interface Slot extends Place {
  id: string;
  title: string;
  checkInEnabled: boolean;
  position: number | null;
  status:
    'enrolled' | 'waitlisted' | 'cancelled_by_activity' | 'waitlist_expired';
}
export interface Notice {
  id: string;
  activityId: string;
  message: string;
  createdAt: number;
  read: boolean;
  kind:
    | 'activity_changed'
    | 'activity_cancelled'
    | 'waitlist_promoted'
    | 'waitlist_expired_1h'
    | 'waitlist_skipped_conflict';
  before?: Place;
  after?: Place;
}
export interface Agenda {
  today: number;
  items: Slot[];
}
export interface Inbox {
  list: (accountId: string, signal: AbortSignal) => Promise<Notice[]>;
  mark: (
    accountId: string,
    ids: string[],
    signal: AbortSignal,
  ) => Promise<Notice[]>;
  count: (accountId: string, signal: AbortSignal) => Promise<number>;
}
// A3.5 交付前只展示 A3.3 已确认的本人有效记录，不从公共取消状态推断参与历史。
export const participantApi: {
  inbox?: Inbox;
  load: (accountId: string, signal: AbortSignal) => Promise<Agenda>;
} = {
  async load(accountId, signal) {
    const activities = await getActivities(signal);
    const viewer = await accountApi.session(signal);
    if (viewer.id !== accountId)
      throw new ApiError(401, 'LOGIN_REQUIRED', '账号已切换，请重新加载。');
    const items: Slot[] = [];
    for (const a of activities) {
      const { status, position } = a.participation;
      if (a.eligibility !== 'AUTHENTICATED' || a.status !== 'open' || !status)
        continue;
      const { id, title, checkInEnabled, startTime, endTime, location } = a;
      items.push({
        id,
        title,
        checkInEnabled,
        startTime,
        endTime,
        location,
        status,
        position,
      });
    }
    return { today: Date.now(), items };
  },
};
