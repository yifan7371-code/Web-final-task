import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ActivityCover } from '@/components/ActivityCover';
import { RosterColumns } from '@/components/ActivityRoster';
import {
  CATEGORY_LABELS,
  formatActivityRange,
} from '@/components/activityPresentation';
import { CancelModal } from '@/components/CancelModal';
import { FeedbackMessage } from '@/components/FeedbackMessage';
import { useSession } from '@/context/SessionContext';
import { useStore } from '@/context/StoreContext';
import { countActivityEnrollments } from '@/domain/enrollment';
import type { Activity, StoreSnapshot } from '@/types';

function getStatus(activity: Activity, now: number) {
  if (activity.status === 'cancelled') return '已取消';
  if (now >= activity.endTime) return '已结束';
  if (now >= activity.startTime) return '进行中';
  return '未开始';
}

interface ManagedActivityProps {
  activity: Activity;
  snapshot: StoreSnapshot;
  onCancelled: () => void;
}

function ManagedActivity({
  activity,
  snapshot,
  onCancelled,
}: ManagedActivityProps) {
  const { currentUser, now } = useSession();
  const [confirming, setConfirming] = useState(false);
  const title = useRef<HTMLAnchorElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const enrolled = countActivityEnrollments(snapshot, activity.id, 'enrolled');
  const waiting = countActivityEnrollments(snapshot, activity.id, 'waitlisted');
  const status = getStatus(activity, now);
  const editable = status === '未开始';

  function closeDialog(cancelled: boolean) {
    setConfirming(false);
    if (cancelled) onCancelled();
    // 成功后原来的取消按钮已移除，焦点交给同一张卡的标题。
    requestAnimationFrame(() => (cancelled ? title : trigger).current?.focus());
  }

  return (
    <article className="managed-activity" data-state={activity.status}>
      <div className="managed-overview">
        <ActivityCover activity={activity} />
        <div className="managed-info">
          <div className="activity-labels">
            <span className="category-label">
              {CATEGORY_LABELS[activity.category]}
            </span>
            <span className="status-label" data-upcoming={editable}>
              {status}
            </span>
          </div>
          <h2>
            <Link ref={title} to={'/activities/' + activity.id}>
              {activity.title}
            </Link>
          </h2>
          <p>
            {formatActivityRange(activity.startTime, activity.endTime)} ·{' '}
            {activity.location}
          </p>
          {activity.status === 'cancelled' ? (
            <p className="managed-reason">取消原因：{activity.cancelReason}</p>
          ) : (
            <div className="managed-numbers">
              <span>
                报名{' '}
                <strong>
                  {enrolled}/{activity.capacity}
                </strong>
              </span>
              <span>
                候补{' '}
                <strong>
                  {waiting}/{activity.waitlistLimit}
                </strong>
              </span>
            </div>
          )}
        </div>
        {editable && (
          <div className="manage-actions">
            <Link className="button" to={'/organizer/' + activity.id + '/edit'}>
              编辑活动
            </Link>
            <button
              type="button"
              className="button cancel-button"
              ref={trigger}
              onClick={() => setConfirming(true)}
            >
              取消活动
            </button>
          </div>
        )}
      </div>
      {activity.status === 'open' && (
        <details className="managed-roster">
          <summary>查看报名与候补名单</summary>
          <RosterColumns
            activityId={activity.id}
            enrollments={snapshot.enrollments}
            userId={currentUser.id}
          />
        </details>
      )}
      {confirming && (
        <CancelModal
          activity={activity}
          affected={enrolled + waiting}
          onClose={closeDialog}
        />
      )}
    </article>
  );
}

export function OrganizerPage() {
  const { currentUser } = useSession();
  const { snapshot, error } = useStore();
  const { state } = useLocation();
  const navigate = useNavigate();
  const [notice, setNotice] = useState<{
    userId: string;
    message: string;
  } | null>(() => (typeof state?.message === 'string' ? state : null));
  useEffect(() => {
    if (state?.message)
      void navigate('/organizer', { replace: true, state: null });
  }, [state, navigate]);
  if (!snapshot)
    return (
      <div className="page-stack">
        <h1>发起管理</h1>
        <p role="status">{error || '正在加载活动…'}</p>
      </div>
    );
  const mine = snapshot.activities
    .filter(({ organizerId }) => organizerId === currentUser.id)
    .sort((a, b) => b.createdAt - a.createdAt || a.startTime - b.startTime);

  return (
    <div className="page-stack">
      <div className="section-heading organizer-heading">
        <div>
          <h1>发起管理</h1>
          <p>
            {currentUser.name} · 我发起的活动 （{mine.length} 场）
          </p>
        </div>
        <Link className="button button-primary" to="/organizer/new">
          <span aria-hidden="true">＋</span>发布活动
        </Link>
      </div>
      <FeedbackMessage
        feedback={
          notice?.userId === currentUser.id
            ? { kind: 'success', message: notice.message }
            : null
        }
        onDismiss={() => setNotice(null)}
        sticky
      />
      {mine.length === 0 && (
        <p className="empty-state">
          你还没有发起活动。点击“发布活动”创建第一场活动。
        </p>
      )}
      {mine.map((activity) => (
        <ManagedActivity
          key={activity.id}
          activity={activity}
          snapshot={snapshot}
          onCancelled={() =>
            setNotice({
              userId: currentUser.id,
              message: '《' + activity.title + '》已取消，报名与候补已关闭。',
            })
          }
        />
      ))}
    </div>
  );
}
