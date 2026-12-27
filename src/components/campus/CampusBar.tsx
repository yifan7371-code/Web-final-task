import { useEffect, useState } from 'react';
import { participantApi } from '@/services/participantSchedule';
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import {
  CalendarDays,
  Compass,
  PanelsTopLeft,
  Plus,
  UserRound,
} from 'lucide-react';
import { useAccount } from '@/context/AccountContext';
import { ActionButton, QueryNotice } from '@/components/RequestControls';
import { loginFor } from './helpers';

const sections = [
  ['/', '发现活动', Compass],
  ['/schedule', '我的日程', CalendarDays],
  ['/organizer', '发起管理', PanelsTopLeft],
  ['/me', '个人中心', UserRound],
] as const;

function UnreadCount({ id }: { id: string }) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    participantApi.inbox
      ?.count(id, c.signal)
      .then((value) => {
        if (!c.signal.aborted) setCount(value);
      })
      .catch(() => {
        // 未读数不可用时保留日程入口。
        if (!c.signal.aborted) setCount(0);
      });
    return () => c.abort();
  }, [id]);
  return count > 0 ? (
    <span className="campus-unread" aria-label={count + ' 条未读通知'}>
      {count > 99 ? '99+' : count}
    </span>
  ) : null;
}

function Navigation() {
  const { account } = useAccount();
  const { pathname } = useLocation();
  return (
    <nav aria-label="主导航" className="campus-nav">
      {sections.map(([path, title, Icon]) => (
        <NavLink key={path} to={path} end={path === '/'}>
          <Icon size={19} aria-hidden="true" />
          {title}
          {path === '/schedule' &&
            account &&
            pathname !== path &&
            participantApi.inbox && (
              <UnreadCount key={account.id + pathname} id={account.id} />
            )}
        </NavLink>
      ))}
    </nav>
  );
}

export function CampusBar() {
  const { account, status, refresh } = useAccount();
  const { pathname, search } = useLocation();
  const publicPage = pathname === '/' || pathname.startsWith('/activities/');
  const guest = status === 'ready' && !account;
  return (
    <header className="campus-top">
      <div className="container campus-bar">
        <Link className="campus-logo" to="/" aria-label="荔园活动站 · 活动大厅">
          <svg aria-hidden="true" viewBox="0 0 40 40" width="37" height="37">
            <path
              fill="currentColor"
              d="M4 35V18a16 16 0 0 1 32 0v17h-7V18a9 9 0 0 0-18 0v17z"
            />
            <path fill="#ec7844" d="M20 14c-1-6 4-10 12-11-1 7-5 11-12 11Z" />
            <circle fill="#f39b54" cx="20" cy="24" r="6" />
          </svg>
          <span>荔园活动站</span>
        </Link>
        <Navigation />
        <div className="campus-tools">
          {status === 'failed' && (
            <ActionButton onClick={refresh}>重试登录状态</ActionButton>
          )}
          {publicPage && guest && (
            <>
              <Link to={loginFor(pathname + search)}>登录</Link>
              <Link className="c-btn solid" to="/register">
                注册
              </Link>
            </>
          )}
          {account &&
            pathname !== '/organizer' &&
            pathname !== '/organizer/new' && (
              <Link className="c-btn solid" to="/organizer/new">
                <Plus size={17} aria-hidden="true" />
                发布活动
              </Link>
            )}
        </div>
      </div>
    </header>
  );
}

// 子路由按用户和路径隔离。身份未确认时不挂载隐私页面。
export function MemberOnly() {
  const { account, status, refresh } = useAccount();
  const { pathname, search } = useLocation();
  if (status === 'failed')
    return <QueryNotice failed message="无法确认登录状态。" retry={refresh} />;
  if (status === 'checking') return <QueryNotice message="正在确认登录状态…" />;
  if (!account) return <Navigate replace to={loginFor(pathname + search)} />;
  return <Outlet key={account.id + ':' + pathname} />;
}
