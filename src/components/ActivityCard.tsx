import { useState } from 'react';
import { Link } from 'react-router-dom';
import { countActivityEnrollments, isWaitlistOpen } from '@/domain/enrollment';
import type { Activity, StoreSnapshot } from '@/types';
import {
  CATEGORY_LABELS,
  formatActivityRange,
  getWaitlistPosition,
} from './activityPresentation';
import { EnrollmentAction } from './EnrollmentAction';
import type { EnrollmentActionKind } from './EnrollmentAction';
import type { Feedback } from './FeedbackMessage';

const defaultCover = `${import.meta.env.BASE_URL}covers/default.svg`;

function localCoverUrl(path: string) {
  return path.startsWith('/covers/')
    ? `${import.meta.env.BASE_URL}${path.slice(1)}`
    : path;
}

interface ActivityCardProps {
  activity: Activity;
  conflicts: Activity[];
  snapshot: StoreSnapshot;
  userId: string;
  now: number;
  onFeedback: (feedback: Feedback) => void;
}

function getCardAvailability({
  activity,
  conflicts,
  snapshot,
  userId,
  now,
}: Omit<ActivityCardProps, 'onFeedback'>) {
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

function getAction(
  activity: Activity,
  now: number,
  state: ReturnType<typeof getCardAvailability>,
): {
  kind?: EnrollmentActionKind;
  reason?: string;
} {
  if (activity.status === 'cancelled') {
    return { reason: `取消原因：${activity.cancelReason ?? '未提供'}` };
  }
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

export function ActivityCard(props: ActivityCardProps) {
  const { activity, conflicts, now, onFeedback } = props;
  const [failedCover, setFailedCover] = useState<string | null>(null);
  const cover =
    failedCover === activity.coverUrl
      ? defaultCover
      : localCoverUrl(activity.coverUrl);
  const availability = getCardAvailability(props);
  const action = getAction(activity, now, availability);

  return (
    <article className="activity-card" data-state={activity.status}>
      <img
        className="activity-cover"
        src={cover}
        alt={activity.coverAlt}
        width="640"
        height="360"
        loading="lazy"
        onError={() => {
          if (cover !== defaultCover) setFailedCover(activity.coverUrl);
        }}
      />
      <div className="activity-card-body">
        <div className="activity-labels">
          <span className="category-label">
            {CATEGORY_LABELS[activity.category]}
          </span>
          <span
            className="status-label"
            data-enrolled={availability.isEnrolled}
          >
            {availability.label}
          </span>
        </div>
        <h3>
          <Link to={`/activities/${activity.id}`}>{activity.title}</Link>
        </h3>
        <p className="activity-description">{activity.description}</p>
        <dl className="activity-meta">
          <div>
            <dt>时间</dt>
            <dd>{formatActivityRange(activity.startTime, activity.endTime)}</dd>
          </div>
          <div>
            <dt>地点</dt>
            <dd>{activity.location}</dd>
          </div>
        </dl>
        <div className="activity-seat-counts">
          <span>
            报名{' '}
            <strong>
              {availability.enrolled}/{activity.capacity}
            </strong>
          </span>
          <span>
            候补{' '}
            <strong>
              {availability.waitlisted}/{activity.waitlistLimit}
            </strong>
          </span>
        </div>
        {conflicts.length > 0 && (
          <p className="conflict-note">
            与已报名的{conflicts.map(({ title }) => `《${title}》`).join('、')}
            时间冲突。
          </p>
        )}
        {action.kind ? (
          <EnrollmentAction
            key={action.kind}
            activityId={activity.id}
            title={activity.title}
            kind={action.kind}
            onFeedback={onFeedback}
          />
        ) : (
          <p className="activity-action-note">{action.reason}</p>
        )}
      </div>
    </article>
  );
}
