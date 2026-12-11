import { countActivityEnrollments, isWaitlistOpen } from '@/domain/enrollment';
import type { Activity, StoreSnapshot } from '@/types';
import { getWaitlistPosition } from './activityPresentation';
import type { EnrollmentActionKind } from './EnrollmentAction';

interface AvailabilityInput {
  activity: Activity;
  conflicts: Activity[];
  snapshot: StoreSnapshot;
  userId: string;
  now: number;
}

export function getActivityAvailability({
  activity,
  conflicts,
  snapshot,
  userId,
  now,
}: AvailabilityInput) {
  const enrolled = countActivityEnrollments(snapshot, activity.id, 'enrolled');
  const waitlisted = countActivityEnrollments(
    snapshot,
    activity.id,
    'waitlisted',
  );
  const position = getWaitlistPosition(
    snapshot.enrollments,
    activity.id,
    userId,
  );
  const isEnrolled = snapshot.enrollments.some(
    (record) =>
      record.activityId === activity.id &&
      record.userId === userId &&
      record.status === 'enrolled',
  );
  const hasStarted = now >= activity.startTime;
  const hasConflict = conflicts.length > 0;
  let label = enrolled >= activity.capacity ? '名额已满' : '可报名';
  if (hasConflict) label = '时间冲突';
  if (hasStarted) label = '已开始';
  if (isEnrolled) label = '已报名';
  if (position > 0) label = `候补第 ${position} 位`;
  if (activity.status === 'cancelled') label = '已取消';
  return {
    enrolled,
    waitlisted,
    position,
    isEnrolled,
    hasStarted,
    hasConflict,
    label,
  };
}

export function getEnrollmentAction(
  activity: Activity,
  now: number,
  state: ReturnType<typeof getActivityAvailability>,
): { kind?: EnrollmentActionKind; reason?: string } {
  if (activity.status === 'cancelled')
    return { reason: `取消原因：${activity.cancelReason ?? '未提供'}` };
  if (state.hasStarted) return { reason: '活动已开始。' };
  if (state.isEnrolled) return { kind: 'withdraw' };
  if (state.position > 0) return { kind: 'leave-waitlist' };
  if (state.hasConflict) return { reason: '退出冲突活动后可报名或候补。' };
  if (state.enrolled < activity.capacity) return { kind: 'enroll' };
  if (!isWaitlistOpen(activity, now)) return { reason: '候补已关闭。' };
  if (state.waitlisted >= activity.waitlistLimit)
    return { reason: '候补名额已满。' };
  return { kind: 'waitlist' };
}
