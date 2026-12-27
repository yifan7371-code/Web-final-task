import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { CheckCheck, Inbox, RefreshCw } from 'lucide-react';
import { useQuery, stamp } from './campus/helpers';
import { QueryNotice } from './RequestControls';
import { useNotices } from '@/context/MemberNotices';
import { getAgenda, type Notice, type Place } from '@/services/memberApi';
import { scheduleLink, time, dateText } from '@/domain/participantWeek';

const names = {
  waitlist_promoted: '候补转正',
  waitlist_expired_1h: '候补截止',
  waitlist_skipped_conflict: '时间冲突',
  activity_changed: '活动变更',
  activity_cancelled: '活动取消',
};
const notes = {
  waitlist_promoted: '你已转为正式报名，请按日程准时参加。',
  waitlist_expired_1h: '距开场已不足或正好一小时，候补已清退，不再排队。',
  waitlist_skipped_conflict: '本次递补因时间冲突跳过，仍保留候补位置。',
};
function period(p: Place) {
  const last =
    dateText(p.endTime) === dateText(p.startTime)
      ? time(p.endTime)
      : stamp(p.endTime);
  return stamp(p.startTime) + ' – ' + last;
}
function Difference({ before, after }: { before: Place; after: Place }) {
  const changed =
    before.startTime !== after.startTime || before.endTime !== after.endTime;
  return (
    <dl className="notice-diff">
      {[before, after].map((p, i) => (
        <div key={i}>
          <dt>{i ? '变更后' : '变更前'}</dt>
          <dd className={changed ? 'changed' : ''}>{period(p)}</dd>
          <dd className={before.location !== after.location ? 'changed' : ''}>
            {p.location}
          </dd>
        </div>
      ))}
    </dl>
  );
}
function Body({ item }: { item: Notice }) {
  if (item.kind === 'activity_changed')
    return <Difference before={item.before} after={item.after} />;
  if (item.kind === 'activity_cancelled')
    return <p className="notice-reason">取消原因：{item.cancelReason}</p>;
  return <p>{notes[item.kind]}</p>;
}
function Message({ item, title }: { item: Notice; title?: string }) {
  const { mark, writing } = useNotices();
  const row = useRef<HTMLElement>(null);
  const label = item.read ? '已读' : '未读';
  return (
    <li>
      <article
        ref={row}
        tabIndex={-1}
        className={'notice-item ' + (item.read ? 'read' : 'unread')}
        aria-label={
          label + ' · ' + names[item.kind] + ' · ' + (title || item.message)
        }
      >
        <div className="notice-meta">
          <strong>{names[item.kind]}</strong>
          <span>{label}</span>
          <time dateTime={new Date(item.createdAt).toISOString()}>
            {stamp(item.createdAt)}
          </time>
        </div>
        <h2>{title || item.message}</h2>
        {title && <p>{item.message}</p>}
        <Body item={item} />
        <div className="notice-actions">
          <Link to={scheduleLink(item.activityId)}>查看日程</Link>
          <Link to={'/activities/' + item.activityId}>活动详情</Link>
          {!item.read && (
            <button
              disabled={writing}
              onClick={() => {
                row.current?.focus({ preventScroll: true });
                mark(item.id);
              }}
              aria-label={'标为已读 · ' + (title || names[item.kind])}
            >
              <CheckCheck size={16} />
              标为已读
            </button>
          )}
        </div>
      </article>
    </li>
  );
}
function NoticeTools({ count }: { count: number }) {
  const { loading, writing, reload, mark } = useNotices();
  const status = useRef<HTMLElement>(null);
  return (
    <div className="notice-tools">
      <strong ref={status} role="status" tabIndex={-1}>
        {count ? '还有 ' + count + ' 条未读' : '全部已读'}
      </strong>
      <button
        disabled={loading || writing}
        onClick={reload}
        aria-label="刷新通知"
      >
        <RefreshCw size={16} />
      </button>
      <button
        disabled={writing || !count}
        onClick={() => {
          status.current?.focus();
          mark();
        }}
      >
        <CheckCheck size={17} />
        全部标为已读
      </button>
    </div>
  );
}
export function MemberInbox() {
  const { data, error, reload, message } = useNotices();
  const schedule = useQuery(getAgenda);
  const titles = new Map(schedule.data?.items.map((s) => [s.id, s.title]));
  if (error) return <QueryNotice failed retry={reload} message={error} />;
  if (!data) return <QueryNotice message="正在读取通知…" />;
  return (
    <div className="notice-center">
      <NoticeTools count={data.unreadCount} />
      {message && <p role="alert">{message}</p>}
      {schedule.error && (
        <p>
          暂时无法读取活动名称。
          <button onClick={schedule.reload}>重试名称</button>
        </p>
      )}
      {data.items.length ? (
        <ul className="notice-list">
          {data.items.map((item) => (
            <Message
              key={item.id}
              item={item}
              title={titles.get(item.activityId)}
            />
          ))}
        </ul>
      ) : (
        <div className="week-empty">
          <Inbox aria-hidden="true" size={34} />
          <h2>暂时没有通知</h2>
          <Link to="/">发现活动</Link>
        </div>
      )}
    </div>
  );
}
