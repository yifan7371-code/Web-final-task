import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { scheduleLink } from '@/domain/participantWeek';
import {
  participantApi,
  type Notice,
  type Place,
  type Inbox,
} from '@/services/participantSchedule';
import { ActionButton, QueryNotice } from './RequestControls';

const when = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const titles = {
  activity_changed: '时间或地点变更',
  activity_cancelled: '活动取消',
  waitlist_promoted: '候补转为正式报名',
  waitlist_expired_1h: '候补已清退',
  waitlist_skipped_conflict: '时间冲突，暂时跳过递补',
};
function describe(p: Place) {
  return when.formatRange(p.startTime, p.endTime) + ' · ' + p.location;
}
function Message({
  item,
  mark,
  busy,
}: {
  item: Notice;
  mark: () => void;
  busy: boolean;
}) {
  return (
    <li className="notification-item" data-read={item.read}>
      <div className="notification-content">
        <div className="notification-heading">
          <h3>{titles[item.kind]}</h3>
          <span className="status-label">{item.read ? '已读' : '未读'}</span>
          <time dateTime={new Date(item.createdAt).toISOString()}>
            {when.format(item.createdAt)}
          </time>
        </div>
        <p>{item.message}</p>
        {item.before && item.after && (
          <dl className="activity-meta">
            <div>
              <dt>原安排</dt>
              <dd>{describe(item.before)}</dd>
            </div>
            <div>
              <dt>新安排</dt>
              <dd>{describe(item.after)}</dd>
            </div>
          </dl>
        )}
        <div className="control-group">
          <Link to={'/activities/' + item.activityId}>活动详情</Link>
          <Link to={scheduleLink(item.activityId)}>定位最新日程</Link>
        </div>
      </div>
      {!item.read && (
        <ActionButton disabled={busy} onClick={mark}>
          标为已读
        </ActionButton>
      )}
    </li>
  );
}
function Messages({ accountId, api }: { accountId: string; api: Inbox }) {
  const [items, set] = useState<Notice[]>();
  const [error, fail] = useState(false);
  const [busy, pending] = useState(false);
  const [attempt, retry] = useState(0);
  const current = useRef<AbortController | null>(null);
  useEffect(() => {
    const c = new AbortController();
    current.current = c;
    api
      .list(accountId, c.signal)
      .then((data) => {
        if (!c.signal.aborted) set(data);
      })
      .catch(() => {
        if (!c.signal.aborted) fail(true);
      });
    return () => current.current?.abort();
  }, [accountId, api, attempt]);
  const saving = useRef(false);
  async function mark(ids: string[]) {
    if (saving.current) return;
    saving.current = true;
    pending(true);
    fail(false);
    const c = new AbortController();
    current.current = c;
    try {
      const result = await api.mark(accountId, ids, c.signal);
      if (!c.signal.aborted) set(result);
    } catch {
      if (!c.signal.aborted) fail(true);
    } finally {
      saving.current = false;
      if (!c.signal.aborted) pending(false);
    }
  }
  if (!items)
    return error ? (
      <QueryNotice
        failed
        message="通知读取失败。"
        retry={() => {
          fail(false);
          retry((n) => n + 1);
        }}
      />
    ) : (
      <QueryNotice message="正在读取通知…" />
    );
  const unread = items.filter((i) => !i.read);
  return (
    <section className="content-section notifications-panel">
      <div className="section-heading">
        <h2 aria-live="polite">站内通知 · {unread.length} 未读</h2>
        <ActionButton
          disabled={busy || !unread.length}
          onClick={() => void mark(unread.map((i) => i.id))}
        >
          全部已读
        </ActionButton>
      </div>
      {error && <p role="alert">未能确认已读状态，请重试。</p>}
      {!items.length && <p>暂无通知。</p>}
      <ul className="notification-list">
        {[...items]
          .sort((a, b) => b.createdAt - a.createdAt)
          .map((item) => (
            <Message
              key={item.id}
              item={item}
              busy={busy}
              mark={() => void mark([item.id])}
            />
          ))}
      </ul>
    </section>
  );
}
export function ParticipantInbox({ accountId }: { accountId: string }) {
  if (!participantApi.inbox)
    return (
      <section className="content-section">
        <h2>站内通知</h2>
        <p role="status">
          站内通知暂未开放。请在活动详情中核对最新时间、地点和报名状态。
        </p>
      </section>
    );
  return (
    <Messages
      key={accountId}
      accountId={accountId}
      api={participantApi.inbox}
    />
  );
}
