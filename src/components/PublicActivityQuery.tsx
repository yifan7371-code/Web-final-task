import { ActivityCommunity } from './ActivityCommunity';
import { scheduleLink } from '@/domain/participantWeek';
import { participantApi } from '@/services/participantSchedule';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useAccount } from '@/context/AccountContext';
import { isActivityId } from '@/domain/validators';
import { ApiError, getActivities, getActivity } from '@/services/httpApi';
import type { PublicActivity } from '@/types/publicActivity';
import { CATEGORY_LABELS } from './activityPresentation';
import { ActivityCover } from './ActivityCover';
import { ActivityParticipation } from './ActivityParticipation';
import { ActionButton, QueryNotice } from './RequestControls';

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

function ScheduleLink({ id }: { id: string }) {
  const [count, setCount] = useState<number>();
  useEffect(() => {
    const c = new AbortController();
    participantApi.inbox
      ?.count(id, c.signal)
      .then((v) => {
        if (!c.signal.aborted) setCount(v);
      })
      .catch(() => {
        /* 通知不可用时保留导航 */
      });
    return () => c.abort();
  }, [id]);
  return (
    <Link to="/schedule">我的日程{count ? ' · ' + count + ' 未读' : ''}</Link>
  );
}

export function PublicHeader({ title }: { title: string }) {
  const { account, status, refresh } = useAccount();
  const location = useLocation();
  const where = location.pathname + location.search;
  const login = '/login?next=' + encodeURIComponent(where);
  const publicView =
    ['/', '/schedule', '/records'].includes(location.pathname) ||
    location.pathname.startsWith('/tickets/') ||
    location.pathname.startsWith('/activities/');
  return (
    <header className="site-header">
      <div className="container header-layout">
        <div className="header-primary">
          <Link to="/" className="brand">
            <span className="brand-mark" aria-hidden="true" />
            {title}
          </Link>
          <nav aria-label="主导航" className="public-access">
            <Link to="/">活动大厅</Link>
            {account && location.pathname !== '/schedule' && (
              <ScheduleLink
                key={account.id + location.pathname}
                id={account.id}
              />
            )}
            {status === 'failed' && (
              <ActionButton onClick={refresh}>重试登录状态</ActionButton>
            )}
            {publicView &&
              status === 'ready' &&
              (account ? (
                <Link className="account-link" to="/me">
                  个人中心
                </Link>
              ) : (
                <>
                  <Link to={login}>登录</Link>
                  <Link className="account-link" to="/register">
                    注册
                  </Link>
                </>
              ))}
            {publicView && (
              <ActionButton disabled title="暂未开放发布">
                发布活动
              </ActionButton>
            )}
          </nav>
        </div>
      </div>
    </header>
  );
}

function ActivityLabels({ activity: a }: { activity: PublicActivity }) {
  return (
    <div className="activity-labels">
      <span className="category-label">{CATEGORY_LABELS[a.category]}</span>
      {a.status === 'cancelled' && <span className="status-label">已取消</span>}
      <span className="status-label" data-check-in={a.checkInEnabled}>
        {a.checkInEnabled ? '现场扫码签到' : '无需签到'}
      </span>
    </div>
  );
}

function ScheduleEntry({ activity }: { activity: PublicActivity }) {
  const { account } = useAccount();
  return account && activity.participation.status ? (
    <Link className="page-link" to={scheduleLink(activity.id)}>
      查看举办周日程
    </Link>
  ) : null;
}

function ActivitySummary({
  activity,
  detail,
  actions,
}: {
  activity: PublicActivity;
  detail: boolean;
  actions?: ReactNode;
}) {
  const a = activity;
  const { account } = useAccount();
  const url = '/activities/' + a.id;
  return (
    <article className="public-activity" aria-label={a.title}>
      <ActivityCover
        activity={{
          title: a.title,
          coverUrl: a.coverUrl ?? '/covers/' + a.category + '.svg',
          coverAlt: a.coverAlt,
        }}
      />
      <div className="public-info">
        <ActivityLabels activity={a} />
        {detail ? (
          <h1>{a.title}</h1>
        ) : (
          <h2>
            <Link to={url}>{a.title}</Link>
          </h2>
        )}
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
        {detail && <p>{a.description}</p>}
        <div className="public-seats">
          {/* 取消会释放所有名额，容量差值仍然存在，但不代表还能报名。 */}
          <strong>
            {a.status === 'cancelled' ? '报名已停止' : '余位 ' + a.remaining}
          </strong>
          <span>
            报名 {a.enrolled}/{a.capacity}
          </span>
          <span>
            候补 {a.waitlisted}/{a.waitlistLimit}
          </span>
        </div>
        {account && a.participation.status && (
          <p>
            {a.participation.status === 'enrolled'
              ? '本人已报名'
              : '本人候补第 ' + a.participation.position + ' 位'}
          </p>
        )}
        {detail ? (
          <>
            {a.status !== 'cancelled' && actions}
            <ScheduleEntry activity={a} />
            <p className="public-reference">
              活动编号 {a.id} · 版本 {a.rev}
            </p>
          </>
        ) : (
          <Link
            className="page-link"
            to={url}
            aria-label={'查看详情：' + a.title}
          >
            查看详情
          </Link>
        )}
      </div>
    </article>
  );
}

type QueryState = { items: PublicActivity[] } | { error: ApiError } | null;

function QueryResult({ id }: { id?: string }) {
  const { account } = useAccount();
  const [state, setState] = useState<QueryState>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const request = id
      ? getActivity(id, signal).then((item) => [item])
      : getActivities(signal);
    request
      .then((items) => {
        if (!signal.aborted) setState({ items });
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
  if (!state.items.length)
    return (
      <QueryNotice message="暂无公开活动，稍后可重新加载。" retry={retry} />
    );
  return (
    <div className={id ? 'public-detail' : 'public-list'}>
      {state.items.map((item) => {
        const summary = (
          <ActivitySummary
            key={item.id}
            activity={item}
            detail={Boolean(id)}
            actions={
              id && (
                <ActivityParticipation
                  activity={item}
                  onActivity={(activity) => setState({ items: [activity] })}
                  onUnavailable={(message) =>
                    setState({
                      error: new ApiError(0, 'REFRESH_REQUIRED', message),
                    })
                  }
                />
              )
            }
          />
        );
        return id ? (
          <ActivityCommunity
            key={item.id}
            viewer={account?.id ?? null}
            activity={item}
          >
            {summary}
          </ActivityCommunity>
        ) : (
          summary
        );
      })}
    </div>
  );
}

// 共享模式只挂载公开查询，不创建演示用户、时钟或本地报名快照。
export function PublicActivityQuery() {
  const { id } = useParams<'id'>();
  const { account } = useAccount();
  return (
    <section className="page-stack">
      {id ? (
        <Link to="/" className="page-link">
          返回活动大厅
        </Link>
      ) : (
        <div className="hall-intro">
          <h1>活动大厅</h1>
          <p>活动时间均为北京时间。出发前请查看集合地点和签到方式。</p>
        </div>
      )}
      {id && !isActivityId(id) ? (
        <QueryNotice failed message="未找到这场活动，请检查链接。" />
      ) : (
        <QueryResult key={(id ?? '/') + ':' + (account?.id ?? '')} id={id} />
      )}
    </section>
  );
}
