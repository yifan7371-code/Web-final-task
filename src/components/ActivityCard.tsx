import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  getActivityAvailability,
  getEnrollmentAction,
} from './activityAvailability';
import type { Activity, StoreSnapshot } from '@/types';
import { CATEGORY_LABELS, formatActivityRange } from './activityPresentation';
import { EnrollmentAction } from './EnrollmentAction';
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

export function ActivityCard(props: ActivityCardProps) {
  const { activity, conflicts, now, onFeedback } = props;
  const [failedCover, setFailedCover] = useState<string | null>(null);
  const cover =
    failedCover === activity.coverUrl
      ? defaultCover
      : localCoverUrl(activity.coverUrl);
  const availability = getActivityAvailability(props);
  const action = getEnrollmentAction(activity, now, availability);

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
