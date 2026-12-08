export type EnrollmentStatus =
  | 'enrolled'
  | 'waitlisted'
  | 'withdrawn'
  | 'waitlist_expired'
  | 'cancelled_by_activity';

export interface EnrollmentRecord {
  id: string;
  activityId: string;
  userId: string;
  userName: string;
  status: EnrollmentStatus;
  /** 原始报名或入队时间戳，用于候补排序。 */
  createdAt: number;
  updatedAt: number;
}
