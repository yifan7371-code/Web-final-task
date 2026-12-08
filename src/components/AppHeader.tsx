import { Link, matchPath, useLocation } from 'react-router-dom';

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
  const activeEntry = navigation.find(
    ({ path, childPath }) =>
      matchPath(path, pathname) ||
      (childPath && matchPath(childPath, pathname)),
  );

  return (
    <header className="site-header">
      <div className="container header-layout">
        <Link className="brand" to="/">
          <span className="brand-mark" aria-hidden="true" />
          {title}
        </Link>
        <nav aria-label="主导航">
          <ul className="nav-list">
            {navigation.map(({ path, label }) => (
              <li key={path}>
                <Link
                  to={path}
                  aria-current={activeEntry?.path === path ? 'page' : undefined}
                >
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <dl className="demo-tools">
          <div>
            <dt>演示用户切换</dt>
            <dd>待接入</dd>
          </div>
          <div>
            <dt>模拟时钟</dt>
            <dd>待接入</dd>
          </div>
        </dl>
      </div>
    </header>
  );
}
