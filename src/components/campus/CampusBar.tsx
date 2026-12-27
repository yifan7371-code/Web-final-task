import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import {
  CalendarDays,
  Bell,
  Compass,
  PanelsTopLeft,
  Plus,
  UserRound,
} from 'lucide-react';
import { useNotices } from '@/context/MemberNotices';
import { useAccount } from '@/context/AccountContext';
import { ActionButton, QueryNotice } from '@/components/RequestControls';
import { loginFor } from './helpers';

const sections = [
  ['/', '发现活动', Compass],
  ['/schedule', '我的日程', CalendarDays],
  ['/organizer', '发起管理', PanelsTopLeft],
  ['/me', '个人中心', UserRound],
] as const;

function Badge() {
  const { data, error } = useNotices();
  const n = data?.unreadCount;
  if (!n && !error) return null;
  return (
    <span className="member-badge" id="member-count" aria-hidden="true">
      {error ? '?' : n && n > 99 ? '99+' : n}
    </span>
  );
}
function Navigation() {
  const { data, error } = useNotices();
  const count = data?.unreadCount;
  const hint = error
    ? '通知读取失败'
    : count
      ? count + ' 条未读通知'
      : undefined;
  return (
    <nav aria-label="主导航" className="campus-nav">
      {sections.map(([path, title, Icon]) => (
        <NavLink
          key={path}
          to={path}
          end={path === '/'}
          aria-description={path === '/schedule' ? hint : undefined}
        >
          <Icon size={19} aria-hidden="true" />
          {title}
          {path === '/schedule' && <Badge />}
        </NavLink>
      ))}
    </nav>
  );
}

function MemberTools({ nickname }: { nickname: string }) {
  const { data } = useNotices();
  const { pathname } = useLocation();
  return (
    <>
      {' '}
      <Link
        className={data?.unreadCount ? 'campus-bell has-unread' : 'campus-bell'}
        to="/schedule?view=inbox"
        aria-label="通知中心"
      >
        <Bell size={20} aria-hidden="true" />
      </Link>
      {pathname !== '/organizer' && pathname !== '/organizer/new' && (
        <Link className="c-btn solid" to="/organizer/new">
          <Plus size={17} aria-hidden="true" />
          发布活动
        </Link>
      )}
      <Link className="campus-avatar" to="/me" aria-label="查看个人资料">
        {Array.from(nickname.trim())[0] || <UserRound size={17} />}
      </Link>
    </>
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
            <circle fill="currentColor" cx="20" cy="24" r="6" />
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
          {account && <MemberTools nickname={account.nickname} />}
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
