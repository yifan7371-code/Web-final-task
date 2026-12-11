export type NotificationType =
  | 'waitlist_promoted'
  | 'waitlist_expired_1h'
  | 'waitlist_skipped_conflict'
  | 'activity_cancelled';

export interface NotificationItem {
  id: string;
  userId: string;
  activityId: string;
  type: NotificationType;
  message: string;
  read: boolean;
  createdAt: number;
}
