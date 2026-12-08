import type { Activity } from './activity';
import type { EnrollmentRecord } from './enrollment';
import type { NotificationItem } from './notification';

export interface StoreSnapshot {
  activities: Activity[];
  enrollments: EnrollmentRecord[];
  notifications: NotificationItem[];
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string };
