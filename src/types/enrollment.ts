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
  /** 退出、转正后仍保留序号。旧静态记录第一次参与排序时补号。 */
  queueNo?: number;
  createdAt: number;
  updatedAt: number;
}
