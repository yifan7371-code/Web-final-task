import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { Bookmark, CalendarDays, MapPin, TriangleAlert } from 'lucide-react';
import { categoryPhoto } from '@/components/campus/photos';
import { ActivityCover } from '@/components/ActivityCover';
import { ActivityParticipation } from '@/components/ActivityParticipation';
import { CATEGORY_LABELS } from '@/components/activityPresentation';
import {
  fieldTime,
  detailPath,
  loginFor,
  timeRange,
  useQuery,
} from '@/components/campus/helpers';
import { QueryNotice } from '@/components/RequestControls';
import { scheduleLink } from '@/domain/participantWeek';
import { timeRangesOverlap } from '@/domain/conflict';
import { useAccount } from '@/context/AccountContext';
import { readHall, useHallTime } from './hallTime';
import type { PublicActivity } from '@/types/publicActivity';
import {
  capacityText,
  defaults,
  hallItems,
  loadFilters,
  recommendations,
  saveFilters,
  selectActivities,
  type Filters,
  type Period,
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

type Feature = {
  choices: PublicActivity[];
  choose: (id: string) => void;
};

function FeaturePicker({
  choices,
  choose,
  active,
}: Feature & { active: string }) {
  if (choices.length < 2) return null;
  return (
    <div className="feature-picker" role="group" aria-label="切换推荐活动">
      {choices.map((item) => (
        <button
          key={item.id}
          aria-label={'展示：' + item.title}
          aria-pressed={item.id === active}
          onClick={() => choose(item.id)}
        />
      ))}
    </div>
  );
}

// 推荐区只做额外展示。用不同的可访问名称区分它和列表中同一场活动。
function cardPrefix(feature?: Feature) {
  return feature ? '推荐活动，' : '';
}

function EventActions({
  activity: a,
  bookmarks,
  refresh,
  feature,
  now,
}: Omit<ItemProps, 'rows'> & { feature?: Feature; now: number }) {
  const { account } = useAccount();
  const path = detailPath(a.id);
  const saved = bookmarks.ids.includes(a.id);
  const prefix = cardPrefix(feature);
  const canJoin = ['ENROLL', 'WAITLIST', 'WITHDRAW'].includes(
    a.participation.choice,
  );
  return (
    <div className="event-actions">
      <Link
        className={feature ? 'c-btn solid' : 'c-btn'}
        to={path}
        aria-label={prefix + '查看详情：' + a.title}
      >
        查看详情
      </Link>
      {account && (
        <button
          className="c-icon favorite"
          title={bookmarks.error || undefined}
          disabled={bookmarks.disabled}
          onClick={() => bookmarks.toggle(a.id)}
          aria-label={
            prefix + (saved ? '取消收藏' : '收藏') + '《' + a.title + '》'
          }
          aria-pressed={saved}
        >
          <Bookmark size={18} fill={saved ? 'currentColor' : 'none'} />
        </button>
      )}

      {account && canJoin && now < a.startTime && (
        <ActivityParticipation
          activity={a}
          onActivity={refresh}
          onUnavailable={refresh}
        />
      )}
      {feature && <FeaturePicker {...feature} active={a.id} />}
    </div>
  );
}
function EventCard({
  activity: a,
  bookmarks,
  refresh,
  rows,
  feature,
  now,
}: ItemProps & { feature?: Feature; now: number }) {
  const path = detailPath(a.id);
  const start = fieldTime(a.startTime);
  const Card = feature ? 'section' : 'article';
  const label = cardPrefix(feature) + a.title;
  return (
    <Card
      className={
        feature
          ? 'event-card event-grid public-activity'
          : 'event-card event-row public-activity'
      }
      aria-label={label}
    >
      <div className="event-info">
        <div className="event-heading">
          <div className="event-labels">
            <span className="event-category">
              {CATEGORY_LABELS[a.category]}
            </span>
            <strong>{capacityText(a, now)}</strong>
            {a.endTime > now && (
              <span className="event-rule" data-check-in={a.checkInEnabled}>
                {a.checkInEnabled ? '现场 6 位签到码' : '无需签到'}
              </span>
            )}
            <Status a={a} />
            {a.participation.status && (
              <Link
                className="event-week"
                to={scheduleLink(a.id)}
                aria-label={cardPrefix(feature) + '查看日程：' + a.title}
              >
                查看日程
              </Link>
            )}
          </div>
          <h2>
            <Link to={path} aria-label={label}>
              {a.title}
            </Link>
          </h2>
          {feature && <div className="event-description">{a.description}</div>}
        </div>
        <div className="event-meta">
          <p>
            <CalendarDays size={16} aria-hidden="true" />
            {timeRange(a)}
          </p>
          <p>
            <MapPin size={16} aria-hidden="true" />
            {a.location}
          </p>
        </div>
        <div className="event-numbers">
          <span>
            报名 {a.enrolled}/{a.capacity}
          </span>
          <span>
            候补 {a.waitlisted}/{a.waitlistLimit}
          </span>
        </div>
        <Conflicts activity={a} rows={rows} />
        <EventActions
          now={now}
          activity={a}
          bookmarks={bookmarks}
          refresh={refresh}
          feature={feature}
        />
      </div>
      <div className="event-picture">
        {!feature && (
          <span
            className="event-date"
            aria-hidden="true"
            data-month={Number(start.slice(5, 7)) + ' 月'}
            data-day={Number(start.slice(8, 10))}
          />
        )}
        <ActivityCover
          activity={{
            title: a.title,
            coverAlt: a.coverAlt,
            coverUrl: a.coverUrl ?? categoryPhoto[a.category],
          }}
        />
      </div>
    </Card>
  );
}

function useHallState(identity: string) {
  const [params, setParams] = useSearchParams();
  const [filters, store] = useState(() => loadFilters(identity));
  const previous = useRef(filters);
  const [persisted, setPersisted] = useState(true);
  const view = params.get('view');
  const bookmarks = view === 'bookmarks';
  const periodKey = bookmarks ? 'bookmarkPeriod' : 'period';
  const period = filters[periodKey];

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
  function choosePeriod(next: Period) {
    change({
      [periodKey]: next,
      ...(next === 'past' ? { capacity: defaults.capacity } : {}),
    });
  }
  return {
    filters:
      period === 'past' ? { ...filters, capacity: defaults.capacity } : filters,
    period,
    choosePeriod,
    change,
    persisted,
    bookmarks,
    toggleBookmarks: () => setParams(bookmarks ? {} : { view: 'bookmarks' }),
  };
}

function Browse({ identity }: { identity: string }) {
  const hall = useHallState(identity);
  const feed = useQuery(readHall);
  const bookmarks = useBookmarks();
  if (feed.error)
    return <QueryNotice failed message={feed.error} retry={feed.reload} />;
  if (!feed.data) return <QueryNotice message="正在读取活动…" />;
  if (!feed.data.rows.length)
    return (
      <QueryNotice
        message="暂无公开活动，稍后可重新加载。"
        retry={feed.reload}
      />
    );
  return (
    <HallResults
      hall={hall}
      rows={feed.data.rows}
      offset={feed.data.offset}
      reload={feed.reload}
      loading={feed.loading}
      bookmarks={bookmarks}
    />
  );
}

function hallTitle(bookmarks: boolean, map: boolean) {
  if (bookmarks) return '我的收藏';
  return map ? '活动地图' : '发现校园活动';
}
function HallResults({
  hall,
  rows,
  offset,
  reload,
  loading,
  bookmarks,
}: {
  hall: ReturnType<typeof useHallState>;
  rows: PublicActivity[];
  offset: number;
  reload: () => void;
  loading: boolean;
  bookmarks: ItemProps['bookmarks'];
}) {
  const { change, filters } = hall;
  const now = useHallTime(rows, offset);
  const items = hallItems(
    rows,
    now,
    hall.bookmarks ? bookmarks.ids : undefined,
    hall.period,
  );
  const { eligible, results, hidden } = selectActivities(items, filters, now);
  const { map } = filters;
  const [selected, select] = useState('');
  const choices = recommendations(results, now);
  const lead = choices.find((item) => item.id === selected) ?? choices[0];
  function choose(id: string) {
    select(id);
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLButtonElement>(
          '.feature-picker [aria-pressed="true"]',
        )
        ?.focus({ preventScroll: true }),
    );
  }
  const featured = !map && !hall.bookmarks && lead;
  return (
    <section className={featured ? 'discovery has-feature' : 'discovery'}>
      <h1 className="hall-heading">{hallTitle(hall.bookmarks, map)}</h1>
      {featured && (
        <EventCard
          key={featured.id}
          now={now}
          activity={featured}
          rows={rows}
          bookmarks={bookmarks}
          refresh={reload}
          feature={{ choices, choose }}
        />
      )}
      <div className="hall-tools">
        <HallFilters {...hall} items={items} reload={reload} />
        <HallNotices hall={hall} bookmarks={bookmarks} hidden={hidden} />
      </div>
      <div className={map ? 'map-layout' : 'hall-list'}>
        {map && (
          <VenueMap
            now={now}
            past={hall.period === 'past'}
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
            <div className="event-list">
              {results.map((a) => (
                <EventCard
                  key={a.id}
                  now={now}
                  activity={a}
                  rows={rows}
                  bookmarks={bookmarks}
                  refresh={reload}
                />
              ))}
            </div>
          ) : (
            <div className="c-panel c-stack empty-box">
              <EmptyResults
                onlySaved={hall.bookmarks}
                empty={!items.length}
                period={hall.period}
                choosePeriod={hall.choosePeriod}
                loading={bookmarks.loading}
                error={bookmarks.error}
                reset={() => change(defaults)}
              />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function EmptyResults({
  onlySaved,
  empty,
  period,
  choosePeriod,
  loading,
  error,
  reset,
}: {
  onlySaved: boolean;
  empty: boolean;
  period: Period;
  choosePeriod: (next: Period) => void;
  loading: boolean;
  error: string;
  reset: () => void;
}) {
  if (onlySaved && (loading || error))
    return <p>{loading ? '正在读取收藏…' : '未能读取收藏，请重试。'}</p>;
  if (!onlySaved && empty)
    return period === 'past' ? (
      <p>暂无已结束的活动。</p>
    ) : (
      <>
        <p>暂无进行中或即将开始的活动。</p>
        <button className="c-btn" onClick={() => choosePeriod('past')}>
          查看已结束活动
        </button>
      </>
    );
  return (
    <>
      <p>{onlySaved ? '这里还没有符合条件的收藏。' : '没有符合条件的活动。'}</p>
      <button className="c-btn" onClick={reset}>
        清空筛选
      </button>
    </>
  );
}

export function Discovery() {
  const { account, status } = useAccount();
  const [params] = useSearchParams();
  if (status === 'checking') return <QueryNotice message="正在核对登录状态…" />;
  if (status === 'failed')
    return <p role="alert">无法确认登录状态，请在顶部重试。</p>;
  if (!account && params.get('view') === 'bookmarks')
    return <Navigate replace to={loginFor('/?view=bookmarks')} />;
  const identity = account?.id ?? 'guest';
  return <Browse key={identity} identity={identity} />;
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
