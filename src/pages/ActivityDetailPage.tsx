import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ActivityCover } from '@/components/ActivityCover';
import { ActivityRoster } from '@/components/ActivityRoster';
import {
  getActivityAvailability,
  getEnrollmentAction,
} from '@/components/activityAvailability';
import {
  CATEGORY_LABELS,
  formatActivityRange,
} from '@/components/activityPresentation';
import { EnrollmentAction } from '@/components/EnrollmentAction';
import { FeedbackMessage } from '@/components/FeedbackMessage';
import type { Feedback } from '@/components/FeedbackMessage';
import { useSession } from '@/context/SessionContext';
import { useStore } from '@/context/StoreContext';
import { findConflictingActivities } from '@/domain/conflict';
import { isActivityId } from '@/domain/validators';
import type { Activity, StoreSnapshot } from '@/types';
import { NotFoundPage } from './NotFoundPage';

export function ActivityDetailPage() {
  const { id } = useParams<'id'>();
  const { snapshot, error } = useStore();
  const { currentUser } = useSession();
  if (!isActivityId(id)) return <NotFoundPage />;
  if (!snapshot)
    return (
      <section className="page-stack">
        <h1>活动详情</h1>
        <p role={error ? 'alert' : 'status'}>{error || '正在加载活动详情…'}</p>
        <Link to="/">返回活动大厅</Link>
      </section>
    );
  const activity = snapshot.activities.find((a) => a.id === id);
  if (!activity) return <NotFoundPage />;
  return (
    <ActivityDetail
      key={`${id}-${currentUser.id}`}
      activity={activity}
      snapshot={snapshot}
    />
  );
}

function ActivityDetail({
  activity,
  snapshot,
}: {
  activity: Activity;
  snapshot: StoreSnapshot;
}) {
  const { currentUser, now } = useSession();
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const conflicts = findConflictingActivities(
    snapshot,
    currentUser.id,
    activity,
  );
  const state = getActivityAvailability({
    activity,
    snapshot,
    userId: currentUser.id,
    now,
    conflicts,
  });
  const action = getEnrollmentAction(activity, now, state);

  return (
    <article
      className="page-stack activity-detail"
      data-state={activity.status}
    >
      <nav className="detail-links" aria-label="详情页导航">
        <Link to="/">返回活动大厅</Link>
        <Link to="/schedule">查看我的一周日程</Link>
      </nav>
      <header className="detail-heading">
        <div className="activity-labels">
          <span className="category-label">
            {CATEGORY_LABELS[activity.category]}
          </span>
          <span className="status-label" data-enrolled={state.isEnrolled}>
            {state.label}
          </span>
        </div>
        <h1>{activity.title}</h1>
        <p>由 {activity.organizerName} 发起</p>
      </header>
      {activity.status === 'cancelled' && (
        <div className="detail-cancelled" role="note" aria-label="活动取消原因">
          <h2>活动已取消</h2>
          <p>取消原因：{activity.cancelReason}</p>
          <p>原报名与候补已终止，占用的日程时间已释放。</p>
        </div>
      )}
      <div className="detail-grid">
        <div className="detail-description content-section">
          <ActivityCover activity={activity} />
          <h2>活动介绍</h2>
          <p className="detail-full-description">{activity.description}</p>
        </div>
        <section
          className="detail-booking content-section"
          aria-labelledby="booking-title"
        >
          <h2 id="booking-title">参与活动</h2>
          <dl className="activity-meta">
            <div>
              <dt>时间</dt>
              <dd>
                {formatActivityRange(activity.startTime, activity.endTime)}
              </dd>
            </div>
            <div>
              <dt>地点</dt>
              <dd>{activity.location}</dd>
            </div>
            <div>
              <dt>发起者</dt>
              <dd>{activity.organizerName}</dd>
            </div>
          </dl>
          <div className="detail-progress">
            <label htmlFor="enrolled-progress">
              报名人数 {state.enrolled}/{activity.capacity}
            </label>
            <progress
              id="enrolled-progress"
              max={activity.capacity}
              value={state.enrolled}
            />
            <label htmlFor="waitlist-progress">
              候补人数 {state.waitlisted}/{activity.waitlistLimit}
            </label>
            <progress
              id="waitlist-progress"
              max={activity.waitlistLimit}
              value={state.waitlisted}
            />
          </div>
          <p className="detail-personal-state" aria-live="polite">
            当前状态：{state.label}
          </p>
          {conflicts.length > 0 && (
            <p className="conflict-note">
              与已报名的{conflicts.map((c) => `《${c.title}》`).join('、')}
              时间冲突。
            </p>
          )}
          {action.kind ? (
            <EnrollmentAction
              key={action.kind}
              activityId={activity.id}
              title={activity.title}
              kind={action.kind}
              onFeedback={setFeedback}
            />
          ) : (
            <div>
              <button
                className="button"
                type="button"
                disabled
                aria-describedby="detail-unavailable-reason"
              >
                {state.label}
              </button>
              <p
                className="activity-action-note"
                id="detail-unavailable-reason"
              >
                {action.reason}
              </p>
            </div>
          )}
          <FeedbackMessage
            feedback={feedback}
            onDismiss={() => setFeedback(null)}
          />
          <p className="detail-cutoff-note">
            候补在开场前 60 分钟统一关闭并自动取消，系统会发送站内通知。
          </p>
        </section>
      </div>
      <ActivityRoster
        activityId={activity.id}
        enrollments={snapshot.enrollments}
        userId={currentUser.id}
      />
    </article>
  );
}
