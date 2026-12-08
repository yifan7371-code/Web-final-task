import { Link } from 'react-router-dom';
import type { ScheduleEntry } from '@/domain/schedule';
import type { EnrollmentRecord } from '@/types';
import { formatTime, getWaitlistPosition } from './activityPresentation';
import { EnrollmentAction } from './EnrollmentAction';
import type { Feedback } from './FeedbackMessage';

interface ScheduleCardProps {
  entry: ScheduleEntry;
  enrollments: EnrollmentRecord[];
  now: number;
  onFeedback: (feedback: Feedback) => void;
}

function getScheduleLabel(entry: ScheduleEntry, records: EnrollmentRecord[]) {
  const { activity, enrollment } = entry;
  if (activity.status === 'cancelled') return '已取消';
  if (enrollment.status === 'waitlisted') {
    return `候补第 ${getWaitlistPosition(records, activity.id, enrollment.userId)} 位`;
  }
  return '已报名';
}

export function ScheduleCard({
  entry,
  enrollments,
  now,
  onFeedback,
}: ScheduleCardProps) {
  const { activity, enrollment, startTime, endTime } = entry;
  const label = getScheduleLabel(entry, enrollments);
  const isCancelled = activity.status === 'cancelled';
  const canLeave = !isCancelled && now < activity.startTime;

  return (
    <article className="schedule-card" data-state={enrollment.status}>
      <p className="schedule-event-time">
        {formatTime(startTime)}–{formatTime(endTime)}
      </p>
      <h4>
        <Link to={`/activities/${activity.id}`}>{activity.title}</Link>
      </h4>
      <p>{activity.location}</p>
      <span className="status-label">{label}</span>
      {isCancelled && (
        <p className="cancel-reason">取消原因：{activity.cancelReason}</p>
      )}
      {canLeave && (
        <EnrollmentAction
          activityId={activity.id}
          title={activity.title}
          kind={
            enrollment.status === 'waitlisted' ? 'leave-waitlist' : 'withdraw'
          }
          onFeedback={onFeedback}
        />
      )}
    </article>
  );
}
