import { useId, useState } from 'react';
import { Link, matchPath, useLocation } from 'react-router-dom';
import { useSession } from '@/context/SessionContext';
import { useStore } from '@/context/StoreContext';
import { formatDateTime } from './activityPresentation';
import { FeedbackMessage } from './FeedbackMessage';
import type { Feedback } from './FeedbackMessage';

const navigation = [
  { path: '/', label: '活动大厅', childPath: '/activities/:id' },
  { path: '/schedule', label: '一周日程' },
  { path: '/organizer', label: '发起管理', childPath: '/organizer/:id/edit' },
  { path: '/organizer/new', label: '发布活动' },
];

interface AppHeaderProps {
  title: string;
}

export function AppHeader({ title }: AppHeaderProps) {
  const { pathname } = useLocation();
  const { currentUser } = useSession();
  const { snapshot } = useStore();
  const unreadCount =
    snapshot?.notifications.filter(
      ({ userId, read }) => userId === currentUser.id && !read,
    ).length ?? 0;
  const activeEntry = navigation.find(
    ({ path, childPath }) =>
      matchPath(path, pathname) ||
      (childPath && matchPath(childPath, pathname)),
  );

  return (
    <header className="site-header">
      <div className="container header-layout">
        <div className="header-primary">
          <Link className="brand" to="/">
            <span className="brand-mark" aria-hidden="true" />
            {title}
          </Link>
          <nav aria-label="主导航">
            <ul className="nav-list">
              {navigation.map(({ path, label }) => {
                const count = path === '/schedule' ? unreadCount : 0;
                return (
                  <li key={path}>
                    <Link
                      to={path}
                      aria-current={
                        activeEntry?.path === path ? 'page' : undefined
                      }
                      aria-label={
                        count > 0 ? `${label}，${count} 条未读通知` : undefined
                      }
                    >
                      <span className="nav-link-content">
                        {label}
                        {count > 0 && (
                          <span className="unread-count" aria-hidden="true">
                            {count}
                          </span>
                        )}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
        </div>
        <DemoTools />
      </div>
    </header>
  );
}

function DemoTools() {
  const {
    users,
    currentUser,
    clock,
    now,
    selectUser,
    advanceClock,
    restoreClock,
  } = useSession();
  const { error, storageNotice, resetDemoData } = useStore();
  const userSelectId = useId();
  const [resetting, setResetting] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [dismissedError, setDismissedError] = useState('');

  async function reset() {
    setResetting(true);
    setFeedback(null);
    restoreClock();
    const result = await resetDemoData();
    setFeedback(
      result.ok
        ? { kind: 'success', message: '演示数据已重置。' }
        : { kind: 'error', message: result.error },
    );
    setResetting(false);
  }

  function changeClock(minutes?: 20 | 60) {
    setFeedback(null);
    if (minutes === undefined) restoreClock();
    else advanceClock(minutes);
  }

  function dismissFeedback() {
    setFeedback(null);
    setDismissedError(error);
  }

  return (
    <div className="demo-tools">
      <div className="demo-user">
        <label htmlFor={userSelectId}>演示用户</label>
        <select
          id={userSelectId}
          value={currentUser.id}
          disabled={resetting}
          onChange={(event) => {
            setFeedback(null);
            selectUser(event.target.value);
          }}
        >
          {users.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <div className="demo-clock" role="group" aria-label="模拟时钟">
        <span className="clock-reading">
          <span>{clock.enabled ? '模拟时间' : '当前时间'}</span>
          <time dateTime={new Date(now).toISOString()}>
            {formatDateTime(now)}
          </time>
        </span>
        <div className="control-group">
          <button
            className="button"
            type="button"
            disabled={resetting}
            onClick={() => changeClock(20)}
          >
            快进 20 分钟
          </button>
          <button
            className="button"
            type="button"
            disabled={resetting}
            onClick={() => changeClock(60)}
          >
            快进 1 小时
          </button>
          <button
            className="button"
            type="button"
            disabled={resetting}
            onClick={() => changeClock()}
          >
            恢复当前时间
          </button>
          <button
            className="button"
            type="button"
            disabled={resetting}
            onClick={() => void reset()}
          >
            {resetting ? '重置中…' : '重置演示数据'}
          </button>
        </div>
      </div>
      {storageNotice && (
        <p role="status" className="storage-notice">
          {storageNotice}
        </p>
      )}
      <FeedbackMessage
        feedback={
          error && error !== dismissedError
            ? { kind: 'error', message: error }
            : feedback
        }
        onDismiss={dismissFeedback}
      />
    </div>
  );
}
