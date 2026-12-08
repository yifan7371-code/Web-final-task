export type NotificationType =
  'waitlist_promoted' | 'waitlist_expired_1h' | 'activity_cancelled';

export interface NotificationItem {
  id: string;
  userId: string;
  activityId: string;
  type: NotificationType;
  message: string;
  read: boolean;
  createdAt: number;
}
