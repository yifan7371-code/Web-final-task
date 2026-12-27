import { useEffect, useState, useRef } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { useAccount } from '@/context/AccountContext';
import { day, week, monday, weeklyItems } from '@/domain/participantWeek';
import {
  participantApi,
  type Agenda,
  type Slot,
} from '@/services/participantSchedule';
import { ActionButton, QueryNotice } from '@/components/RequestControls';
import { ParticipantInbox } from '@/components/ParticipantInbox';
import { ApiError } from '@/services/httpApi';

const date = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: 'numeric',
  day: 'numeric',
});
const time = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const range = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: 'long',
  day: 'numeric',
});
const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function label(a: Slot) {
  switch (a.status) {
    case 'waitlisted':
      return '候补第 ' + a.position + ' 位';
    case 'cancelled_by_activity':
      return '已取消 · 不占时段';
    case 'waitlist_expired':
      return '候补已清退';
    default:
      return '正式报名';
  }
}
function Card({
  item: a,
  start,
  focus,
}: {
  item: Slot;
  start: number;
  focus: boolean;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focus) ref.current?.focus();
  }, [focus]);
  return (
    <article
      ref={ref}
      tabIndex={-1}
      className="schedule-card"
      data-selected={focus || undefined}
      data-state={a.status}
      aria-label={a.title}
    >
      <span className="status-label">{label(a)}</span>
      <h4>
        <Link to={'/activities/' + a.id}>{a.title}</Link>
      </h4>
      <strong>
        {a.startTime < start ? '前日续' : time.format(a.startTime)} –{' '}
        {a.endTime > start + day
          ? '跨日'
          : a.endTime === start + day
            ? '24:00'
            : time.format(a.endTime)}
      </strong>
      <span>{a.location}</span>
      {a.status === 'enrolled' && (
        <>
          <span>{a.checkInEnabled ? '现场扫码签到' : '无需签到'}</span>
          <Link to={'/tickets/' + a.id}>查看活动票</Link>
        </>
      )}
    </article>
  );
}

function WeekView({ agenda, reload }: { agenda: Agenda; reload: () => void }) {
  const [params, set] = useSearchParams();
  const target = params.get('activity');
  const selected = agenda.items.find((a) => a.id === target);
  const stamp = Number(params.get('week'));
  const anchor =
    Number.isSafeInteger(stamp) && stamp > 0 && stamp < 8640000000000000 - week
      ? stamp
      : agenda.today;
  const start = monday(selected?.startTime ?? anchor);
  const [waiting, toggleWaiting] = useState(true);
  const [history, toggleHistory] = useState(true);
  const days = weeklyItems(agenda.items, start, waiting, history);
  return (
    <section className="schedule-section" aria-label="一周日程">
      <div className="schedule-toolbar">
        <div className="section-heading">
          <h2 aria-live="polite">
            {range.formatRange(start, start + week - 1)}
          </h2>
          <div className="control-group" role="group" aria-label="切换周次">
            <ActionButton onClick={() => set({ week: String(start - week) })}>
              上一周
            </ActionButton>
            <ActionButton onClick={() => set({})}>本周</ActionButton>
            <ActionButton onClick={() => set({ week: String(start + week) })}>
              下一周
            </ActionButton>
          </div>
        </div>
        <div className="control-group">
          <label className="check-field">
            <input
              type="checkbox"
              checked={waiting}
              onChange={(e) => toggleWaiting(e.target.checked)}
            />
            显示候补
          </label>
          <ActionButton onClick={reload}>刷新日程</ActionButton>
          {participantApi.inbox && (
            <label className="check-field">
              <input
                type="checkbox"
                checked={history}
                onChange={(e) => toggleHistory(e.target.checked)}
              />
              显示取消和清退
            </label>
          )}
        </div>
      </div>
      {target && !selected && (
        <p role="status">当前日程中没有这场活动，请返回详情核对报名状态。</p>
      )}
      <div className="weekly-grid">
        {days.map(({ date: d, entries }, i) => (
          <section key={d} className="schedule-day" aria-label={weekdays[i]}>
            <h3>
              <span>{weekdays[i]}</span>
              <span>{date.format(d)}</span>
            </h3>
            <div className="schedule-day-content">
              {entries.length === 0 && <p className="empty-day">暂无安排</p>}
              {entries.map((a) => (
                <Card
                  key={a.id}
                  item={a}
                  start={d}
                  focus={a.id === target && a.startTime >= d}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
    </section>
  );
}

function ScheduleData({ id }: { id: string }) {
  const [agenda, update] = useState<Agenda>();
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  const { refresh } = useAccount();
  useEffect(() => {
    const c = new AbortController();
    participantApi
      .load(id, c.signal)
      .then((result) => {
        if (!c.signal.aborted) update(result);
      })
      .catch((error) => {
        if (c.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) refresh();
        fail(true);
      });
    return () => c.abort();
  }, [id, attempt, refresh]);
  if (failed)
    return (
      <QueryNotice
        failed
        message="日程读取失败，请检查网络或登录状态。"
        retry={() => {
          fail(false);
          retry((n) => n + 1);
        }}
      />
    );
  if (!agenda) return <QueryNotice message="正在读取日程…" />;
  return (
    <WeekView
      agenda={agenda}
      reload={() => {
        update(undefined);
        retry((n) => n + 1);
      }}
    />
  );
}

export function ParticipantSchedule() {
  const { account, status } = useAccount();
  const { pathname, search } = useLocation();
  if (status === 'checking') return <QueryNotice message="正在核对登录状态…" />;
  if (status === 'failed')
    return <QueryNotice failed message="请在导航栏重试登录状态。" />;
  if (!account)
    return (
      <Navigate
        replace
        to={'/login?next=' + encodeURIComponent(pathname + search)}
      />
    );
  const inbox = new URLSearchParams(search).get('view') === 'inbox';
  return (
    <div className="page-stack" key={account.id}>
      <div className="section-heading">
        <h1>我的日程</h1>
        <nav aria-label="日程与通知" className="control-group schedule-links">
          <Link
            className={inbox ? 'button' : 'button button-primary'}
            aria-current={!inbox ? 'page' : undefined}
            to="/schedule"
          >
            一周日程
          </Link>
          <Link
            className={!inbox ? 'button' : 'button button-primary'}
            aria-current={inbox ? 'page' : undefined}
            to="/schedule?view=inbox"
          >
            站内通知
          </Link>
          <Link className="button" to="/records">
            报名历史
          </Link>
          <Link className="button" to="/records?view=visits">
            到场足迹
          </Link>
        </nav>
      </div>
      {inbox ? (
        <ParticipantInbox accountId={account.id} />
      ) : (
        <>
          <p>
            按北京时间显示。候补不占用名额。
            {!participantApi.inbox &&
              '目前仅显示有效报名和候补，取消及清退记录暂未开放。'}
          </p>
          <ScheduleData id={account.id} />
        </>
      )}
    </div>
  );
}
