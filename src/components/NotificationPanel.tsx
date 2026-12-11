import { useState } from 'react';
import { useSession } from '@/context/SessionContext';
import { useStore } from '@/context/StoreContext';
import type { NotificationType } from '@/types';
import { formatDateTime } from './activityPresentation';
import { FeedbackMessage } from './FeedbackMessage';
import type { Feedback } from './FeedbackMessage';

const notificationLabels: Record<NotificationType, string> = {
  waitlist_promoted: '候补替补成功',
  waitlist_expired_1h: '候补自动取消',
  waitlist_skipped_conflict: '候补递补跳过',
  activity_cancelled: '活动取消',
};

export function NotificationPanel() {
  const { currentUser } = useSession();
  const { snapshot, markNotificationRead } = useStore();
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const items = (snapshot?.notifications ?? [])
    .filter((item) => item.userId === currentUser.id)
    .sort((left, right) => right.createdAt - left.createdAt);
  const hasUnread = items.some((item) => !item.read);

  async function markRead(id: string) {
    setPending(true);
    const result = await markNotificationRead(id);
    setFeedback(
      result.ok
        ? {
            kind: 'success',
            message: id === 'all' ? '通知已全部标为已读。' : '通知已标为已读。',
          }
        : { kind: 'error', message: result.error },
    );
    setPending(false);
  }

  return (
    <section
      className="content-section notifications-panel"
      aria-labelledby="notifications-title"
    >
      <div className="section-heading">
        <h2 id="notifications-title">站内通知</h2>
        {items.length > 0 && (
          <button
            className="button"
            type="button"
            disabled={!hasUnread || pending}
            onClick={() => void markRead('all')}
          >
            全部已读
          </button>
        )}
      </div>
      <FeedbackMessage
        feedback={feedback}
        onDismiss={() => setFeedback(null)}
      />
      {items.length === 0 ? (
        <p>暂无通知。</p>
      ) : (
        <ul className="notification-list">
          {items.map((item) => (
            <li
              key={item.id}
              className="notification-item"
              data-read={item.read}
            >
              <div className="notification-content">
                <div className="notification-heading">
                  <h3>{notificationLabels[item.type]}</h3>
                  <span className="status-label">
                    {item.read ? '已读' : '未读'}
                  </span>
                  <time dateTime={new Date(item.createdAt).toISOString()}>
                    {formatDateTime(item.createdAt)}
                  </time>
                </div>
                <p>{item.message}</p>
              </div>
              {!item.read && (
                <button
                  className="button notification-action"
                  type="button"
                  disabled={pending}
                  onClick={() => void markRead(item.id)}
                >
                  标为已读
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
