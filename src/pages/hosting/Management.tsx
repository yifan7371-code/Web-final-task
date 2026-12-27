import { useCallback, useState, type ReactNode } from 'react';
import { Link, useParams, useMatch } from 'react-router-dom';
import {
  ArrowLeft,
  CalendarDays,
  ChevronRight,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { QueryNotice } from '@/components/RequestControls';
import { ActivityCover } from '@/components/ActivityCover';
import { categoryPhoto, useCampusCovers } from '@/components/campus/photos';
import { stamp, timeRange, useQuery } from '@/components/campus/helpers';
import { isActivityId } from '@/domain/validators';
import { getHostedActivities } from '@/services/activityCreationApi';
import { getActivity } from '@/services/httpApi';
import { getRoster } from '@/services/organizerApi';
import type { PublicActivity } from '@/types/publicActivity';
import type { Roster } from '@/types/organizer';

export const managePath = (id: string) => '/organizer/' + id;
export type Snapshot = { activity: PublicActivity; roster: Roster };

export async function readManagement(
  id: string,
  signal: AbortSignal,
): Promise<Snapshot> {
  // 公开详情不提供发起人编号。名单读权限由服务端检查，通过后才渲染私有操作。
  const roster = await getRoster(id, signal);
  const activity = await getActivity(id, signal);
  signal.throwIfAborted();
  if (roster.rev !== activity.rev || activity.status !== roster.status)
    throw new Error('活动刚有更新，请重新加载，核对名单和活动信息。');
  return { roster, activity };
}

export function ManageRoute({
  children,
}: {
  children: (snapshot: Snapshot, reload: () => void) => ReactNode;
}) {
  const { id } = useParams<'id'>();
  if (!isActivityId(id)) return <QueryNotice failed message="活动编号无效。" />;
  return (
    <Permission key={id} id={id}>
      {children}
    </Permission>
  );
}

function Permission({
  id,
  children,
}: {
  id: string;
  children: (snapshot: Snapshot, reload: () => void) => ReactNode;
}) {
  const read = useCallback(
    (signal: AbortSignal) => readManagement(id, signal),
    [id],
  );
  const q = useQuery(read);
  const local = useMatch('/organizer/:id/checkin') && q.data;
  return (
    <div className="c-stack">
      <Link
        className="c-text back-link"
        to={local ? managePath(id) : '/organizer'}
      >
        <ArrowLeft size={16} />
        {local ? '返回本场管理' : '返回发起管理'}
      </Link>
      {q.error ? (
        <QueryNotice failed message={q.error} retry={q.reload} />
      ) : q.data ? (
        children(q.data, q.reload)
      ) : (
        <QueryNotice message="正在读取你的活动和名单…" />
      )}
    </div>
  );
}

export function HostedList() {
  const [tab, setTab] = useState('全部');
  const q = useQuery(getHostedActivities);
  const covers = useCampusCovers(Boolean(q.data?.length));
  const items = q.data?.filter(
    (a) => tab === '全部' || (tab === '已取消') === (a.status === 'cancelled'),
  );
  return (
    <div className="c-stack hosted-page">
      <div className="c-row">
        <h1>发起管理</h1>
        <Link className="c-btn solid" to="/organizer/new">
          <Plus size={17} />
          发布活动
        </Link>
      </div>
      <div className="c-row">
        <div role="group" aria-label="场次状态" className="c-flow">
          {['全部', '未取消', '已取消'].map((name) => (
            <button
              key={name}
              className="c-btn"
              aria-pressed={name === tab}
              onClick={() => setTab(name)}
            >
              {name}
            </button>
          ))}
        </div>
        <button
          className="c-icon"
          aria-label="刷新我发起的活动"
          disabled={q.loading}
          onClick={q.reload}
        >
          <RefreshCw size={17} />
        </button>
      </div>
      {q.error ? (
        <QueryNotice message={q.error} failed retry={q.reload} />
      ) : items ? (
        <div className="host-list">
          {items.length === 0 && (
            <div className="empty-box c-panel">
              <p>这里还没有活动。</p>
            </div>
          )}
          {items.map((a) => (
            <Link
              className="host-card c-panel"
              key={a.id}
              to={managePath(a.id)}
            >
              <span className="host-date" aria-hidden="true">
                {covers?.get(a.id) ? (
                  <ActivityCover
                    activity={{
                      title: a.title,
                      coverAlt: '',
                      coverUrl: covers.get(a.id) ?? '/covers/default.svg',
                    }}
                  />
                ) : (
                  <CalendarDays size={23} />
                )}
              </span>
              <div className="c-stack">
                <div className="c-flow">
                  <h2>{a.title}</h2>
                  <span className="badge">
                    {a.checkInEnabled ? '现场 6 位签到码' : '无需签到'}
                  </span>
                  {a.status === 'cancelled' && (
                    <span className="badge off">已取消</span>
                  )}
                </div>
                <p>
                  {stamp(a.startTime)} · {a.location}
                </p>
              </div>
              <span className="host-open">
                管理 <ChevronRight aria-hidden="true" size={16} />
              </span>
            </Link>
          ))}
        </div>
      ) : (
        <QueryNotice message="正在读取我发起的活动…" />
      )}
    </div>
  );
}
export function ActivityTitle({
  activity: a,
  subtitle,
}: {
  activity: PublicActivity;
  subtitle: string;
}) {
  return (
    <div className="manage-title c-stack">
      <div className="manage-photo" aria-hidden="true">
        <ActivityCover
          activity={{
            title: a.title,
            coverAlt: '',
            coverUrl: a.coverUrl ?? categoryPhoto[a.category],
          }}
        />
      </div>
      <div className="c-flow">
        <span className="badge">{subtitle}</span>
        <span className="c-muted">
          {a.checkInEnabled ? '现场 6 位签到码' : '无需签到'}
        </span>
        {a.status === 'cancelled' && <span className="badge off">已取消</span>}
      </div>
      <h1>{a.title}</h1>
      <p>
        {timeRange(a)} · {a.location}
      </p>
    </div>
  );
}
