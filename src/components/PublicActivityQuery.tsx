import { ActivityComments } from './ActivityComments';
import { categoryPhoto } from './campus/photos';
import { ParticipantCheckIn, ConflictDetails } from './ParticipantCheckIn';
import '@/styles/participant-detail.css';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAccount } from '@/context/AccountContext';
import { scheduleLink } from '@/domain/participantWeek';
import { isActivityId } from '@/domain/validators';
import { ApiError, getActivity } from '@/services/httpApi';
import type { PublicActivity } from '@/types/publicActivity';
import { CATEGORY_LABELS } from './activityPresentation';
import { ActivityCover } from './ActivityCover';
import { ActivityParticipation } from './ActivityParticipation';
import { Bookmark } from 'lucide-react';
import { useBookmarks } from '@/pages/discovery/bookmarks';
import { QueryNotice } from './RequestControls';

const when = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function ActivityLabels({ activity: a }: { activity: PublicActivity }) {
  return (
    <div className="activity-labels">
      <span className="category-label">{CATEGORY_LABELS[a.category]}</span>
      {a.status === 'cancelled' && <span className="status-label">已取消</span>}
      <span className="status-label" data-check-in={a.checkInEnabled}>
        {a.checkInEnabled ? '现场 6 位签到码' : '无需签到'}
      </span>
    </div>
  );
}

function DetailBookmark({ activity: a }: { activity: PublicActivity }) {
  const bookmarks = useBookmarks();
  const saved = bookmarks.ids.includes(a.id);
  if (bookmarks.error)
    return (
      <div className="c-flow">
        <span role="status">收藏暂不可用</span>
        <button className="c-btn" onClick={bookmarks.reload}>
          重试收藏
        </button>
      </div>
    );
  return (
    <button
      className="c-btn"
      disabled={bookmarks.disabled}
      aria-pressed={saved}
      aria-label={(saved ? '取消收藏' : '收藏') + '《' + a.title + '》'}
      onClick={() => bookmarks.toggle(a.id)}
    >
      <Bookmark
        size={16}
        fill={saved ? 'currentColor' : 'none'}
        aria-hidden="true"
      />
      {saved ? '取消收藏' : '收藏'}
    </button>
  );
}

function DetailStatus({ activity: a }: { activity: PublicActivity }) {
  const { account } = useAccount();
  if (!account || a.status === 'cancelled') return null;
  if (a.participation.choice === 'TIME_CONFLICT')
    return <ConflictDetails activity={a} />;
  return a.checkInEnabled && a.participation.status === 'enrolled' ? (
    <ParticipantCheckIn key={a.rev} activity={a} />
  ) : null;
}
function ActivitySummary({
  activity,
  actions,
}: {
  activity: PublicActivity;
  actions?: ReactNode;
}) {
  const a = activity;
  const { account } = useAccount();
  return (
    <article className="public-activity" aria-label={a.title}>
      <ActivityCover
        activity={{
          title: a.title,
          coverUrl: a.coverUrl ?? categoryPhoto[a.category],
          coverAlt: a.coverAlt,
        }}
      />
      <div className="public-info">
        <div className="c-row">
          <ActivityLabels activity={a} />
          {account && <DetailBookmark activity={a} />}
        </div>
        <h1>{a.title}</h1>
        <dl className="activity-meta">
          <div>
            <dt>时间</dt>
            <dd>{when.formatRange(a.startTime, a.endTime)}</dd>
          </div>
          <div>
            <dt>地点</dt>
            <dd>{a.location}</dd>
          </div>
        </dl>
        <div className="public-seats">
          {/* 取消会释放所有名额，容量差值仍然存在，但不代表还能报名。 */}
          <strong>
            {a.status === 'cancelled' ? '报名已停止' : '余位 ' + a.remaining}
          </strong>
          <span>
            报名 {a.enrolled}/{a.capacity}
            <progress
              aria-label="报名进度"
              value={a.enrolled}
              max={a.capacity}
            />
          </span>
          <span>
            候补 {a.waitlisted}/{a.waitlistLimit}
            <progress
              aria-label="候补进度"
              value={a.waitlisted}
              max={a.waitlistLimit}
            />
          </span>
        </div>
        {account && a.participation.status && (
          <div className="control-group">
            <p>
              {a.participation.status === 'enrolled'
                ? '本人已报名'
                : '本人候补第 ' + a.participation.position + ' 位'}
            </p>
            <Link className="page-link" to={scheduleLink(a.id)}>
              查看举办周日程
            </Link>
            {a.participation.status === 'enrolled' && (
              <Link className="page-link" to={'/tickets/' + a.id}>
                查看活动票
              </Link>
            )}
          </div>
        )}
        {a.status !== 'cancelled' && actions}
      </div>
      <div className="detail-extra">
        <section className="detail-copy">
          <h2>活动说明</h2>
          <p>{a.description}</p>
          <p className="public-reference">
            活动编号 {a.id} · 版本 {a.rev}
          </p>
        </section>
        <DetailStatus activity={a} />
      </div>
    </article>
  );
}

type QueryState = { item: PublicActivity } | { error: ApiError } | null;

function QueryResult({ id }: { id: string }) {
  const [state, setState] = useState<QueryState>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    getActivity(id, signal)
      .then((item) => {
        if (!signal.aborted) setState({ item });
      })
      .catch((error) => {
        if (!signal.aborted) setState({ error });
      });
    return () => controller.abort();
  }, [id, attempt]);

  function retry() {
    setState(null);
    setAttempt((n) => n + 1);
  }

  if (!state) return <QueryNotice message="正在读取活动…" />;
  if ('error' in state) {
    const missing = state.error.code === 'ACTIVITY_NOT_FOUND';
    return (
      <QueryNotice
        message={state.error.message}
        failed
        retry={missing ? undefined : retry}
      />
    );
  }
  const { item } = state;
  return (
    <div className="public-detail">
      <ActivitySummary
        activity={item}
        actions={
          <ActivityParticipation
            activity={item}
            onActivity={(activity) => setState({ item: activity })}
            onUnavailable={(message) =>
              setState({ error: new ApiError(0, 'REFRESH_REQUIRED', message) })
            }
          />
        }
      />
      <ActivityComments id={id} />
    </div>
  );
}

export function PublicActivityQuery() {
  const { id } = useParams<'id'>();
  const { account, status } = useAccount();
  // 详情会随身份返回本人的报名状态。等待会话确认，避免以临时访客身份多读一次。
  if (status === 'checking') return <QueryNotice message="正在核对登录状态…" />;
  return (
    <section className="page-stack">
      <Link to="/" className="page-link">
        返回活动大厅
      </Link>
      {isActivityId(id) ? (
        <QueryResult key={id + ':' + (account?.id ?? '')} id={id} />
      ) : (
        <QueryNotice failed message="未找到这场活动，请检查链接。" />
      )}
    </section>
  );
}
