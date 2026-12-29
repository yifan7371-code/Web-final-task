import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  MapPin,
  RefreshCw,
  CheckCheck,
} from 'lucide-react';
import {
  day,
  week,
  weeklyItems,
  current,
  monday,
  focusItem,
  parseSchedule,
  shortDate,
  range,
  time,
  weekAllowed,
} from '@/domain/participantWeek';
import { stamp } from '@/components/campus/helpers';
import { ActivityCover } from '@/components/ActivityCover';
import { useCampusCovers } from '@/components/campus/photos';
import { QueryNotice } from '@/components/RequestControls';
import { MemberInbox } from '@/components/MemberInbox';
import { useMemberAgenda, useNotices } from '@/context/MemberNotices';
import { useScheduleExit } from '@/components/ScheduleExit';
import type { Agenda, Slot } from '@/services/memberApi';

type Target = ReturnType<typeof parseSchedule>;
const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
function sliceTime(s: Slot, date: number) {
  const from = s.startTime < date ? '接上日' : time(s.startTime);
  const until = s.endTime > date + day ? '至次日' : time(s.endTime);
  return from + ' – ' + until;
}
function Status({ s }: { s: Slot }) {
  if (s.status === 'cancelled_by_activity') return <>已取消</>;
  if (s.status === 'waitlisted') return <>候补第 {s.position} 位</>;
  if (s.checkedInAt !== null)
    return (
      <>
        <CheckCheck aria-hidden="true" size={16} /> 已签到
      </>
    );
  return <>已报名</>;
}
type Actions = {
  busy: boolean;
  exit: (s: Slot, button: HTMLButtonElement) => void;
};
type BoardProps = {
  covers?: ReadonlyMap<string, string>;
  today: number;
  target?: Slot;
  actions: Actions;
  start: number;
};
type CardProps = BoardProps & { s: Slot; date: number };
function Reminder({ s }: { s: Slot }) {
  if (s.status !== 'enrolled') return null;
  if (!s.checkInEnabled) return <p>无需签到</p>;
  return <p>{s.checkedInAt ? stamp(s.checkedInAt) : '现场 6 位签到码'}</p>;
}
function TicketLink({ s }: { s: Slot }) {
  if (s.status !== 'enrolled') return null;
  return (
    <Link className="week-ticket" to={'/tickets/' + s.id}>
      查看活动票
    </Link>
  );
}
function WeekCover({ s, covers }: Pick<CardProps, 's' | 'covers'>) {
  const photo = covers?.get(s.id);
  if (!photo) return null;
  return (
    <div className="week-picture" aria-hidden="true">
      <ActivityCover
        activity={{ title: s.title, coverAlt: '', coverUrl: photo }}
      />
    </div>
  );
}
function Card({ s, date, target, today, actions, start, covers }: CardProps) {
  const ref = useRef<HTMLElement>(null);
  const first = date === start || s.startTime >= date;
  const focus = target?.enrollmentId === s.enrollmentId && first;
  useEffect(() => {
    if (!focus) return;
    const frame = requestAnimationFrame(() => {
      ref.current?.focus({ preventScroll: true });
      ref.current?.scrollIntoView({ block: 'center', inline: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [focus, s.enrollmentId, s.startTime]);
  const label = s.status === 'waitlisted' ? '退出候补' : '退出报名';
  return (
    <article
      ref={ref}
      tabIndex={-1}
      aria-label={s.title}
      className={'week-event ' + s.status}
    >
      <WeekCover s={s} covers={covers} />
      <div className="week-time">{sliceTime(s, date)}</div>
      <h3>{s.title}</h3>
      <div className="week-venue">
        <MapPin size={15} aria-hidden="true" />
        {s.location}
      </div>
      <div className="week-status">
        <Status s={s} />
      </div>
      {s.cancelReason && <p>取消原因：{s.cancelReason}</p>}
      <Reminder s={s} />
      {first && <TicketLink s={s} />}
      <div className="week-actions">
        <Link to={'/activities/' + s.id}>详情</Link>
        {first && current(s) && today < s.startTime && (
          <button
            type="button"
            disabled={actions.busy}
            onClick={(e) => actions.exit(s, e.currentTarget)}
          >
            {label}
          </button>
        )}
      </div>
    </article>
  );
}
function DayColumn({
  date,
  entries,
  index,
  ...board
}: BoardProps & { date: number; entries: Slot[]; index: number }) {
  const today = board.today >= date && board.today < date + day;
  const [open, setOpen] = useState(entries.length > 0);
  const heading = (
    <>
      <span>{weekdays[index]}</span>
      <strong>{shortDate(date)}</strong>
      {today && <b>今天</b>}
    </>
  );
  return (
    <section
      className={'week-day' + (today ? ' today' : '')}
      aria-label={weekdays[index]}
    >
      <h2 className="week-wide">{heading}</h2>
      <h2 className="week-narrow">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={'items-' + date}
          onClick={() => setOpen(!open)}
        >
          {heading}
          <small>{entries.length} 场</small>
          <ChevronDown aria-hidden="true" size={18} />
        </button>
      </h2>
      <div
        className={'week-items' + (open ? '' : ' folded')}
        id={'items-' + date}
      >
        {entries.map((s) => (
          <Card key={s.enrollmentId} {...board} s={s} date={date} />
        ))}
        {!entries.length && <span className="week-free">暂无安排</span>}
      </div>
    </section>
  );
}
type Filters = { waiting: boolean; cancelled: boolean };
const defaultFilters = { waiting: true, cancelled: false };
function Toolbar({
  start,
  filters,
  set,
  refresh,
  busy,
}: {
  start: number;
  filters: Filters;
  set: (v: Filters) => void;
  refresh: () => void;
  busy: boolean;
}) {
  const navigate = useNavigate();
  function step(delta: number) {
    navigate(delta ? '/schedule?week=' + (start + delta) : '/schedule');
  }
  return (
    <div className="week-tools">
      <div className="week-nav">
        <button
          aria-label="上一周"
          disabled={!weekAllowed(start - week)}
          onClick={() => step(-week)}
        >
          <ChevronLeft size={19} />
        </button>
        <button onClick={() => step(0)}>本周</button>
        <button
          aria-label="下一周"
          disabled={!weekAllowed(start + week)}
          onClick={() => step(week)}
        >
          <ChevronRight size={19} />
        </button>
      </div>
      <h2 aria-live="polite">{range(start)}</h2>
      <div className="week-options">
        <label>
          <input
            type="checkbox"
            checked={filters.waiting}
            onChange={() => set({ ...filters, waiting: !filters.waiting })}
          />
          候补中
        </label>
        <label>
          <input
            type="checkbox"
            checked={filters.cancelled}
            onChange={() => set({ ...filters, cancelled: !filters.cancelled })}
          />
          已取消
        </label>
        <button aria-label="刷新日程" disabled={busy} onClick={refresh}>
          <RefreshCw size={17} />
        </button>
      </div>
    </div>
  );
}
function Empty({ filtered, reset }: { filtered: boolean; reset: () => void }) {
  return (
    <div className="week-empty">
      <CalendarDays size={32} aria-hidden="true" />
      <h2>{filtered ? '没有符合筛选条件的活动' : '这周还没有活动'}</h2>
      {filtered ? (
        <button onClick={reset}>恢复筛选</button>
      ) : (
        <>
          <Link to="/">发现活动</Link> · <Link to="/schedule">回到本周</Link>
        </>
      )}
    </div>
  );
}
function hint(target: Target, s: Slot | undefined, showCancelled: boolean) {
  if (target.type === 'invalid')
    return '日程链接无效，请选择一个有效的周一或活动。';
  if (target.type !== 'activity') return '';
  if (!s) return '未找到你在这场活动的报名记录。';
  if (s.status === 'cancelled_by_activity' && !showCancelled)
    return '《' + s.title + '》已取消。' + s.cancelReason;
  if (s.status === 'withdrawn')
    return '你已退出《' + s.title + '》，不再占用日程。';
  if (s.status === 'waitlist_expired')
    return '《' + s.title + '》候补已截止，你已离开队列。';
  return '';
}
function Board({
  agenda,
  target,
  refresh,
  loading,
  actions,
}: {
  agenda: Agenda;
  target: Target;
  refresh: () => void;
  loading: boolean;
  actions: Actions;
}) {
  const [filters, set] = useState(defaultFilters);
  const { today, items } = agenda;
  const match =
    target.type === 'activity' ? focusItem(items, target.id) : undefined;
  const located = match?.enrollmentId;
  useEffect(() => {
    // 返回活动直达链接时恢复可见性，普通切周保留筛选和按钮焦点。
    if (located) set(defaultFilters);
  }, [located]);
  const note = hint(target, match, filters.cancelled);
  const start =
    target.type === 'week' ? target.start : monday(match?.startTime ?? today);
  const days = weeklyItems(items, start, filters.waiting, filters.cancelled);
  const any = days.some((d) => d.entries.length);
  const covers = useCampusCovers(any);
  const filtered =
    !any &&
    weeklyItems(
      items,
      start,
      defaultFilters.waiting,
      defaultFilters.cancelled,
    ).some((d) => d.entries.length);
  return (
    <>
      <Toolbar
        start={start}
        filters={filters}
        set={set}
        refresh={refresh}
        busy={loading || actions.busy}
      />
      {note && (
        <p className="week-feedback" role="status">
          {note} <Link to="/schedule">回到本周</Link> ·{' '}
          <Link to="/">发现活动</Link>
        </p>
      )}
      {any ? (
        <div className="week-grid">
          {days.map((d, index) => (
            <DayColumn
              key={[d.date, located, !!d.entries.length].join(':')}
              {...d}
              index={index}
              covers={covers}
              target={match}
              start={start}
              today={today}
              actions={actions}
            />
          ))}
        </div>
      ) : (
        <Empty filtered={filtered} reset={() => set(defaultFilters)} />
      )}
    </>
  );
}
function Calendar({ target }: { target: Target }) {
  const { data, error, loading, reload } = useMemberAgenda();
  const notices = useNotices();
  const sync = () => {
    reload();
    notices.reload();
  };
  const { actions, feedback } = useScheduleExit(sync);
  if (error)
    return (
      <>
        {feedback}
        <QueryNotice failed retry={reload} message={error} />
      </>
    );
  if (!data) return <QueryNotice message="正在读取日程…" />;
  return (
    <>
      {feedback}
      <Board
        agenda={data}
        target={target}
        refresh={sync}
        loading={loading}
        actions={actions}
      />
    </>
  );
}

export function MemberSchedule() {
  const { search } = useLocation();
  const target = parseSchedule(search);
  const inbox = target.type === 'inbox';
  return (
    <section className="member-space">
      <header className="member-heading">
        <h1>{inbox ? '站内通知' : '我的日程'}</h1>
        <nav aria-label="日程与通知">
          <Link to="/schedule" aria-current={!inbox ? 'page' : undefined}>
            <CalendarDays size={17} />
            一周日程
          </Link>
          <Link
            to="/schedule?view=inbox"
            aria-current={inbox ? 'page' : undefined}
          >
            <Bell size={17} />
            站内通知
          </Link>
        </nav>
      </header>
      {inbox ? <MemberInbox /> : <Calendar target={target} />}
    </section>
  );
}
