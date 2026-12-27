import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import {
  ArrowUpRight,
  Bookmark,
  CalendarDays,
  MapPin,
  TriangleAlert,
} from 'lucide-react';
import { ActivityCover } from '@/components/ActivityCover';
import { ActivityParticipation } from '@/components/ActivityParticipation';
import { CATEGORY_LABELS } from '@/components/activityPresentation';
import {
  detailPath,
  loginFor,
  timeRange,
  useQuery,
} from '@/components/campus/helpers';
import { QueryNotice } from '@/components/RequestControls';
import { timeRangesOverlap } from '@/domain/conflict';
import { useAccount } from '@/context/AccountContext';
import { getActivities } from '@/services/httpApi';
import type { PublicActivity } from '@/types/publicActivity';
import {
  capacityText,
  defaults,
  loadFilters,
  saveFilters,
  selectActivities,
  type Filters,
} from './filters';
import { useBookmarks } from './bookmarks';
import { HallFilters } from './HallFilters';
import { VenueMap } from './VenueMap';

type ItemProps = {
  activity: PublicActivity;
  rows: PublicActivity[];
  bookmarks: ReturnType<typeof useBookmarks>;
  refresh: () => void;
};

function Status({ a }: { a: PublicActivity }) {
  const { choice, status, position } = a.participation;
  if (a.status === 'cancelled')
    return <span className="badge off">已取消</span>;
  if (status === 'enrolled') return <span className="badge">本人已报名</span>;
  if (status === 'waitlisted')
    return <span className="badge">本人候补第 {position} 位</span>;
  if (choice === 'TIME_CONFLICT')
    return <span className="badge warn">时间冲突</span>;
  if (choice === 'WAITLIST') return <span className="badge warn">可候补</span>;
  return null;
}

function Conflicts({
  activity: a,
  rows,
}: Pick<ItemProps, 'activity' | 'rows'>) {
  if (a.participation.choice !== 'TIME_CONFLICT') return null;
  const clashes = rows.filter(
    (item) =>
      item.id !== a.id &&
      item.status === 'open' &&
      item.participation.status === 'enrolled' &&
      timeRangesOverlap(item.startTime, item.endTime, a.startTime, a.endTime),
  );
  return (
    <div className="small-warning">
      与
      {clashes.length ? (
        clashes.map((item) => (
          <Link key={item.id} to={detailPath(item.id)}>
            《{item.title}》
          </Link>
        ))
      ) : (
        <Link to="/schedule">我的日程</Link>
      )}
      时间冲突。请先核对已报名的活动。
    </div>
  );
}

function EventCard({ activity: a, bookmarks, refresh, rows }: ItemProps) {
  const { account } = useAccount();
  const path = detailPath(a.id);
  const saved = bookmarks.ids.includes(a.id);
  const canJoin = ['ENROLL', 'WAITLIST', 'WITHDRAW'].includes(
    a.participation.choice,
  );
  return (
    <article className="event-card public-activity" aria-label={a.title}>
      <div className="event-picture">
        <ActivityCover
          activity={{
            title: a.title,
            coverAlt: a.coverAlt,
            coverUrl: a.coverUrl ?? '/covers/' + a.category + '.svg',
          }}
        />
        <span className="event-tag">{CATEGORY_LABELS[a.category]}</span>
        {account && (
          <button
            className="c-icon favorite"
            title={bookmarks.error || undefined}
            disabled={bookmarks.disabled}
            onClick={() => bookmarks.toggle(a.id)}
            aria-label={(saved ? '取消收藏' : '收藏') + '《' + a.title + '》'}
            aria-pressed={saved}
          >
            <Bookmark size={18} fill={saved ? 'currentColor' : 'none'} />
          </button>
        )}
      </div>
      <div className="event-info">
        <div className="c-flow">
          <span className="event-rule" data-check-in={a.checkInEnabled}>
            {a.checkInEnabled ? '现场扫码签到' : '无需签到'}
          </span>
          <Status a={a} />
        </div>
        <h2>
          <Link to={path}>{a.title}</Link>
        </h2>
        <p>
          <CalendarDays size={16} aria-hidden="true" />
          {timeRange(a)}
        </p>
        <p>
          <MapPin size={16} aria-hidden="true" />
          {a.location}
        </p>
        <Conflicts activity={a} rows={rows} />
        <div className="event-numbers">
          <strong>{capacityText(a)}</strong>
          <span>
            报名 {a.enrolled}/{a.capacity}
          </span>
          <span>
            候补 {a.waitlisted}/{a.waitlistLimit}
          </span>
        </div>
        <div className="event-actions">
          <Link className="c-btn" to={path} aria-label={'查看详情：' + a.title}>
            查看详情
            <ArrowUpRight size={16} />
          </Link>
          {account && canJoin && (
            <ActivityParticipation
              activity={a}
              onActivity={refresh}
              onUnavailable={refresh}
            />
          )}
        </div>
      </div>
    </article>
  );
}

function useHallState(identity: string) {
  const [params, setParams] = useSearchParams();
  const [filters, store] = useState(() => loadFilters(identity));
  const previous = useRef(filters);
  const [persisted, setPersisted] = useState(true);
  const view = params.get('view');
  const bookmarks = view === 'bookmarks';

  // 只在地址变化时应用明确的视图。切回列表时，旧地址可能比本地状态晚一帧更新。
  useEffect(() => {
    if (view !== 'map' && view !== 'list') return;
    const map = view === 'map';
    store((current) => (current.map === map ? current : { ...current, map }));
  }, [view]);

  useEffect(() => {
    if (filters === previous.current) return;
    previous.current = filters;
    setPersisted(saveFilters(identity, filters));
  }, [identity, filters]);

  function change(patch: Partial<Filters>) {
    const next = { ...filters, ...patch };
    store(next);
    if (patch.map !== undefined && !bookmarks)
      setParams(next.map ? { view: 'map' } : {}, { replace: true });
  }
  return {
    filters,
    change,
    persisted,
    bookmarks,
    toggleBookmarks: () => setParams(bookmarks ? {} : { view: 'bookmarks' }),
  };
}

function Browse({
  identity,
  schedule,
}: {
  identity: string;
  schedule: boolean;
}) {
  const hall = useHallState(identity);
  const feed = useQuery(getActivities);
  const bookmarks = useBookmarks();
  if (feed.error)
    return <QueryNotice failed message={feed.error} retry={feed.reload} />;
  if (!feed.data) return <QueryNotice message="正在读取活动…" />;
  if (!feed.data.length && !schedule)
    return (
      <QueryNotice
        message="暂无公开活动，稍后可重新加载。"
        retry={feed.reload}
      />
    );
  return (
    <HallResults
      hall={hall}
      rows={feed.data}
      reload={feed.reload}
      loading={feed.loading}
      bookmarks={bookmarks}
      schedule={schedule}
    />
  );
}

function HallResults({
  hall,
  rows,
  reload,
  loading,
  bookmarks,
  schedule,
}: {
  hall: ReturnType<typeof useHallState>;
  rows: PublicActivity[];
  reload: () => void;
  loading: boolean;
  bookmarks: ItemProps['bookmarks'];
  schedule: boolean;
}) {
  const { change, filters } = hall;
  const items = rows.filter((a) =>
    schedule
      ? Boolean(a.participation.status)
      : !hall.bookmarks || bookmarks.ids.includes(a.id),
  );
  const { eligible, results, hidden } = selectActivities(
    items,
    schedule ? { ...defaults, showConflict: true } : filters,
  );
  const map = !schedule && filters.map;
  return (
    <section className="discovery">
      {schedule ? (
        <div className="c-row">
          <h1>我的日程</h1>
          <button className="c-btn" onClick={reload}>
            刷新日程
          </button>
        </div>
      ) : (
        <HallFilters {...hall} items={items} reload={reload} />
      )}
      <HallNotices hall={hall} bookmarks={bookmarks} hidden={hidden} />
      <div className={map ? 'map-layout' : 'hall-list'}>
        {map && (
          <VenueMap
            selected={filters.venue}
            items={eligible}
            choose={(venue) => change({ venue })}
          />
        )}
        <div className="hall-results" aria-busy={loading}>
          <div className="c-row results-count">
            <span aria-live="polite">共 {results.length} 场活动</span>
            <span>北京时间</span>
          </div>
          {results.length ? (
            <div className="event-grid">
              {results.map((a) => (
                <EventCard
                  key={a.id}
                  activity={a}
                  rows={rows}
                  bookmarks={bookmarks}
                  refresh={reload}
                />
              ))}
            </div>
          ) : (
            <div className="c-panel c-stack empty-box">
              {schedule ? (
                <>
                  <p>还没有已报名或候补的活动。</p>
                  <Link to="/">发现活动</Link>
                </>
              ) : (
                <EmptyResults
                  onlySaved={hall.bookmarks}
                  loading={bookmarks.loading}
                  error={bookmarks.error}
                  reset={() => change(defaults)}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function EmptyResults({
  onlySaved,
  loading,
  error,
  reset,
}: {
  onlySaved: boolean;
  loading: boolean;
  error: string;
  reset: () => void;
}) {
  if (onlySaved && (loading || error))
    return <p>{loading ? '正在读取收藏…' : '未能读取收藏，请重试。'}</p>;
  return (
    <>
      <p>{onlySaved ? '这里还没有符合条件的收藏。' : '没有符合条件的活动。'}</p>
      <button className="c-btn" onClick={reset}>
        清空筛选
      </button>
    </>
  );
}

// 日程页交接前只投影本人真实报名和候补，B2 接入后移除 schedule 分支。
export function Discovery({ schedule = false }: { schedule?: boolean }) {
  const { account, status } = useAccount();
  const [params] = useSearchParams();
  if (status === 'checking') return <QueryNotice message="正在核对登录状态…" />;
  if (status === 'failed')
    return <p role="alert">无法确认登录状态，请在顶部重试。</p>;
  if (!account && params.get('view') === 'bookmarks')
    return <Navigate replace to={loginFor('/?view=bookmarks')} />;
  const identity = account?.id ?? 'guest';
  return <Browse key={identity} identity={identity} schedule={schedule} />;
}

function HallNotices({
  hall,
  bookmarks,
  hidden,
}: {
  hall: ReturnType<typeof useHallState>;
  bookmarks: ItemProps['bookmarks'];
  hidden: number;
}) {
  return (
    <>
      {!hall.persisted && (
        <p role="status">浏览器无法保留筛选，本页仍可使用。</p>
      )}
      {bookmarks.error && (hall.bookmarks || !bookmarks.disabled) && (
        <div className="c-flow c-muted small-warning">
          收藏功能暂不可用。{bookmarks.error}
          <button className="c-text" onClick={bookmarks.reload}>
            重试收藏
          </button>
        </div>
      )}
      {hidden > 0 && (
        <div className="c-flow c-muted">
          <TriangleAlert size={15} />
          已隐藏 {hidden} 场时间冲突的活动
          <button
            className="c-text"
            onClick={() => hall.change({ showConflict: true })}
          >
            显示时间冲突
          </button>
        </div>
      )}
    </>
  );
}
