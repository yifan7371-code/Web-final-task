import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { useAccount } from '@/context/AccountContext';
import { scheduleLink } from '@/domain/participantWeek';
import { isActivityId } from '@/domain/validators';
import { downloadCalendar } from '@/domain/activityCalendar';
import { ActionButton, QueryNotice } from '@/components/RequestControls';
import { ApiError } from '@/services/httpApi';
import { loadTicket, type Ticket } from '@/services/participantTickets';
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
          <dd>{a.checkInEnabled ? '现场 6 位签到码' : '无需签到'}</dd>
        </div>
        <div>
          <dt>报名编号</dt>
          <dd className="ticket-reference">{ticket.enrollmentId}</dd>
        </div>
      </dl>
      {a.checkInEnabled && (
        <p>到场后，请在活动详情页填写发起人公布的 6 位签到码。</p>
      )}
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

function PersonalData({ accountId, id }: { accountId: string; id: string }) {
  const { refresh } = useAccount();
  const [view, set] = useState<{ ticket: Ticket | null } | 'failed' | null>(
    null,
  );
  const [attempt, retry] = useState(0);
  function reload() {
    set(null);
    retry((n) => n + 1);
  }
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function read() {
      try {
        const ticket = await loadTicket(accountId, id, signal);
        if (!signal.aborted) set({ ticket });
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) refresh();
        set('failed');
      }
    }
    function visibility() {
      if (document.hidden) {
        controller.abort();

        set(null);
      } else reload();
    }
    if (!document.hidden) void read();
    document.addEventListener('visibilitychange', visibility);
    return () => {
      controller.abort();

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
  if (!isActivityId(eid))
    return <QueryNotice failed message="活动编号无效。" />;
  return (
    <section className="page-stack">
      <div className="section-heading">
        <h1>我的活动票</h1>
        <Link to={scheduleLink(eid)}>返回我的日程</Link>
      </div>
      <PersonalData
        key={account.id + ':' + eid}
        accountId={account.id}
        id={eid}
      />
    </section>
  );
}
