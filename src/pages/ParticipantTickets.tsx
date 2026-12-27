import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { useAccount } from '@/context/AccountContext';
import { scheduleLink } from '@/domain/participantWeek';
import { isActivityId } from '@/domain/validators';
import { downloadCalendar } from '@/domain/activityCalendar';
import { ActionButton, QueryNotice } from '@/components/RequestControls';
import { ApiError } from '@/services/httpApi';
import {
  loadTicket,
  loadHistory,
  footprints,
  openingLead,
  visibleCode,
  validAttendance,
  ticketApi,
  type Ticket,
  type History,
  type RecordItem,
} from '@/services/participantTickets';
import '@/styles/participant-tickets.css';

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
const labels = {
  enrolled: '正式报名',
  waitlisted: '候补中',
  waitlist_expired: '候补已清退',
  cancelled_by_activity: '活动已取消',
  withdrawn: '已退出',
};

function ScanPanel({ slot, check }: Ticket) {
  const opens = slot.startTime - openingLead;
  if (!check)
    return (
      <p>签到从 {when.format(opens)} 开放至活动结束。个人签到码暂未接入。</p>
    );
  if (validAttendance({ ...slot, checkedAt: check.checkedAt }))
    return (
      <p className="ticket-success">已签到 · {when.format(check.checkedAt)}</p>
    );
  if (check.now < opens)
    return <p>开放时间为 {when.format(opens)}，请届时再来亮码。</p>;
  if (check.now >= slot.endTime) return <p>签到已结束。</p>;
  const code = visibleCode(slot, check);
  if (!code) return <p role="status">暂时无法亮码，请刷新活动票。</p>;
  return (
    <div className="ticket-code">
      <QRCodeSVG
        value={code}
        size={212}
        marginSize={4}
        level="M"
        aria-label="本人签到二维码"
        role="img"
      />
      <p>请向本场发起人出示，勿转发。签到后自动更新。</p>
    </div>
  );
}

export function TicketFace({
  ticket,
  reload,
}: {
  ticket: Ticket;
  reload: () => void;
}) {
  const { slot: a, rev } = ticket;
  if (a.status === 'waitlisted')
    return (
      <section className="content-section">
        <h2>{a.title}</h2>
        <p>候补第 {a.position} 位，递补成功后可查看活动票。</p>
        <ActionButton onClick={reload}>刷新顺位</ActionButton>
      </section>
    );
  if (a.status !== 'enrolled') return <p>当前没有有效活动票。</p>;
  return (
    <article className="participant-ticket" aria-label={a.title}>
      <header>
        <span>正式报名 · {ticket.nickname}</span>
        <h2>{a.title}</h2>
      </header>
      <dl>
        <div>
          <dt>时间 · 北京时间</dt>
          <dd>{when.formatRange(a.startTime, a.endTime)}</dd>
        </div>
        <div>
          <dt>地点</dt>
          <dd>{a.location}</dd>
        </div>
        <div>
          <dt>签到方式</dt>
          <dd>{a.checkInEnabled ? '现场扫码签到' : '无需签到'}</dd>
        </div>
        <div>
          <dt>报名编号</dt>
          <dd className="ticket-reference">{ticket.enrollmentId}</dd>
        </div>
      </dl>
      {a.checkInEnabled && <ScanPanel {...ticket} />}
      <footer className="control-group">
        <ActionButton
          className="button-primary"
          onClick={() => downloadCalendar(a, rev)}
        >
          导出日历 (.ics)
        </ActionButton>
        <ActionButton onClick={reload}>刷新活动票</ActionButton>
        <Link to={'/activities/' + a.id}>活动详情</Link>
      </footer>
    </article>
  );
}

function RecordRow({ item: a }: { item: RecordItem }) {
  const active = a.status === 'enrolled';
  return (
    <li className="notification-item">
      <div>
        <h3>
          <Link to={'/activities/' + a.id}>{a.title}</Link>
        </h3>
        <p>
          {when.formatRange(a.startTime, a.endTime)} · {a.location}
        </p>
        <span>
          {labels[a.status]}
          {a.position ? '第 ' + a.position + ' 位' : ''}
        </span>
        {active && !a.checkInEnabled && <span> · 无需签到</span>}
        {validAttendance(a) && (
          <span> · 到场于 {when.format(a.checkedAt)}</span>
        )}
      </div>
      {active && (
        <Link className="page-link" to={'/tickets/' + a.id}>
          查看活动票
        </Link>
      )}
    </li>
  );
}
function EmptyRecords({ visits }: { visits: boolean }) {
  if (visits && !ticketApi.history) return null;
  return <p>{visits ? '暂无到场足迹。' : '暂无报名记录。'}</p>;
}
export function Records({
  history,
  visits,
}: {
  history: History;
  visits: boolean;
}) {
  const items = visits ? footprints(history) : history.items;
  return (
    <>
      <nav className="control-group" aria-label="个人记录">
        <Link
          className={visits ? 'button' : 'button button-primary'}
          to="/records"
          aria-current={!visits ? 'page' : undefined}
        >
          报名历史
        </Link>
        <Link
          className={visits ? 'button button-primary' : 'button'}
          to="/records?view=visits"
          aria-current={visits ? 'page' : undefined}
        >
          到场足迹
        </Link>
      </nav>
      {visits && (
        <p>仅统计已结束且签到有效的活动。无需签到的活动保留在报名历史中。</p>
      )}
      {!ticketApi.history && (
        <p role="status">
          {visits
            ? '到场记录暂未接入。'
            : '目前仅显示有效报名和候补，完整历史暂未接入。'}
        </p>
      )}
      {!items.length && <EmptyRecords visits={visits} />}
      <ul className="notification-list">
        {[...items]
          .sort((a, b) => b.startTime - a.startTime)
          .map((item, i) => (
            <RecordRow key={item.id + '-' + i} item={item} />
          ))}
      </ul>
    </>
  );
}

type View = { ticket: Ticket | null } | { history: History } | 'failed' | null;

function watchTicket(ticket: Ticket | null, reload: () => void) {
  const check = ticket?.check;
  if (!ticket || !check || check.now >= ticket.slot.endTime) return;
  const boundary =
    check.now < ticket.slot.startTime - openingLead
      ? ticket.slot.startTime - openingLead
      : ticket.slot.endTime;
  const expiry =
    check.expiresAt && check.expiresAt > check.now ? check.expiresAt : boundary;
  return window.setTimeout(
    reload,
    Math.min(15000, boundary - check.now, expiry - check.now),
  );
}

function PersonalData({
  accountId,
  id,
  visits,
}: {
  accountId: string;
  id?: string;
  visits: boolean;
}) {
  const { refresh } = useAccount();
  const [view, set] = useState<View>(null);
  const [attempt, retry] = useState(0);
  function reload() {
    set(null);
    retry((n) => n + 1);
  }
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined;
    async function read() {
      try {
        const result = id
          ? { ticket: await loadTicket(accountId, id, signal) }
          : { history: await loadHistory(accountId, signal) };
        if (signal.aborted) return;
        set(result);
        if ('ticket' in result)
          timer = watchTicket(result.ticket ?? null, reload);
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) refresh();
        set('failed');
      }
    }
    function visibility() {
      if (document.hidden) {
        controller.abort();
        window.clearTimeout(timer);
        set(null);
      } else reload();
    }
    if (!document.hidden) void read();
    document.addEventListener('visibilitychange', visibility);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [accountId, id, attempt, refresh]);
  if (!view) return <QueryNotice message="正在核对本人记录…" />;
  if (view === 'failed')
    return (
      <QueryNotice
        failed
        retry={reload}
        message="未能核对本人记录，请重新加载。"
      />
    );
  if ('history' in view)
    return <Records history={view.history} visits={visits} />;
  if (!view.ticket)
    return (
      <QueryNotice message="当前没有这场活动的有效报名。" retry={reload} />
    );
  return <TicketFace ticket={view.ticket} reload={reload} />;
}
export function ParticipantTickets() {
  const { account, status } = useAccount();
  const { pathname, search } = useLocation();
  const { eid } = useParams();
  const visits = new URLSearchParams(search).get('view') === 'visits';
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
  if (eid && !isActivityId(eid))
    return <QueryNotice failed message="活动编号无效。" />;
  return (
    <section className="page-stack">
      <div className="section-heading">
        <h1>{eid ? '我的活动票' : visits ? '到场足迹' : '报名历史'}</h1>
        <Link to={eid ? scheduleLink(eid) : '/schedule'}>返回我的日程</Link>
      </div>
      <PersonalData
        key={account.id + ':' + (eid ?? '')}
        accountId={account.id}
        id={eid}
        visits={visits}
      />
    </section>
  );
}
