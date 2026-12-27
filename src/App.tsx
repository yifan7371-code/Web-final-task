import { useEffect, useRef } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppHeader } from '@/components/AppHeader';
import { NoticeProvider } from '@/context/MemberNotices';
import { AccountProvider } from '@/context/AccountContext';
import { AccessPage, ProfilePage } from '@/pages/AccountPages';
import { PublicActivityQuery } from '@/components/PublicActivityQuery';
import { CampusBar, MemberOnly } from '@/components/campus/CampusBar';
import { ScheduleRecovery } from '@/components/ScheduleExit';
import { DetailWeekLink, MemberSchedule } from '@/pages/MemberSchedule';
import { Discovery } from '@/pages/discovery/Discovery';
import { SessionProvider } from '@/context/SessionContext';
import { StoreProvider } from '@/context/StoreContext';
import { ActivityDetailPage } from '@/pages/ActivityDetailPage';
import { ActivityFormPage } from '@/pages/ActivityFormPage';
import { HallPage } from '@/pages/HallPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { OrganizerPage } from '@/pages/OrganizerPage';
import { SchedulePage } from '@/pages/SchedulePage';

import { HostedList, ManageRoute } from '@/pages/hosting/Management';
import { Editor } from '@/pages/hosting/Editor.jsx';
import { CheckIn } from '@/pages/hosting/CheckIn';
import { Report } from '@/pages/hosting/Report';
import { Overview } from '@/pages/hosting/Overview';

const shared = import.meta.env.VITE_API_MODE === 'http';

interface AppProps {
  title: string;
}

export function App({ title }: AppProps) {
  if (shared)
    return (
      <AccountProvider>
        <NoticeProvider>
          <AppLayout title={title} />
        </NoticeProvider>
      </AccountProvider>
    );
  return (
    <SessionProvider>
      <StoreProvider>
        <AppLayout title={title} />
      </StoreProvider>
    </SessionProvider>
  );
}

function AppLayout({ title }: AppProps) {
  const main = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const lastPath = useRef(pathname);
  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    main.current?.focus({ preventScroll: true });
    document.scrollingElement?.scrollTo(0, 0);
  }, [pathname]);
  return (
    <div className={shared ? 'app-shell campus' : 'app-shell'}>
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          // 静态站使用哈希路由，跳到正文时不改写当前地址。
          event.preventDefault();
          main.current?.focus();
          main.current?.scrollIntoView({ block: 'start' });
        }}
      >
        跳至主要内容
      </a>
      {shared ? <CampusBar /> : <AppHeader title={title} />}
      <main
        ref={main}
        className="container site-main"
        id="main-content"
        tabIndex={-1}
      >
        {shared ? (
          <Routes>
            <Route path="/" element={<Discovery />} />
            <Route element={<MemberOnly />}>
              <Route path="/organizer" element={<HostedList />} />
              <Route path="/organizer/new" element={<Editor />} />
              <Route
                path="/organizer/:id"
                element={
                  <ManageRoute>
                    {(snapshot, reload) => (
                      <Overview snapshot={snapshot} reload={reload} />
                    )}
                  </ManageRoute>
                }
              />
              <Route
                path="/organizer/:id/edit"
                element={
                  <ManageRoute>
                    {({ activity }) => <Editor original={activity} />}
                  </ManageRoute>
                }
              />
              <Route
                path="/organizer/:id/scan"
                element={
                  <ManageRoute>
                    {(snapshot) => <CheckIn snapshot={snapshot} />}
                  </ManageRoute>
                }
              />
              <Route
                path="/organizer/:id/report"
                element={
                  <ManageRoute>
                    {(snapshot) => <Report snapshot={snapshot} />}
                  </ManageRoute>
                }
              />
            </Route>
            <Route
              element={
                <ScheduleRecovery>
                  <MemberOnly />
                </ScheduleRecovery>
              }
            >
              <Route path="/schedule" element={<MemberSchedule />} />
            </Route>
            <Route
              path="/activities/:id"
              element={
                <div className="week-detail">
                  <DetailWeekLink />
                  <PublicActivityQuery />
                </div>
              }
            />
            <Route path="/login" element={<AccessPage />} />
            <Route path="/register" element={<AccessPage register />} />
            <Route path="/me" element={<ProfilePage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        ) : (
          <Routes>
            <Route path="/" element={<HallPage />} />
            {/* 需求清单的示例编号 1 对应预置的第一场讲坛。 */}
            <Route
              path="/activities/1"
              element={<Navigate to="/activities/activity-lecture" replace />}
            />
            <Route path="/activities/:id" element={<ActivityDetailPage />} />
            <Route path="/schedule" element={<SchedulePage />} />
            <Route path="/organizer" element={<OrganizerPage />} />
            <Route path="/organizer/new" element={<ActivityFormPage />} />
            <Route path="/organizer/:id/edit" element={<ActivityFormPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        )}
      </main>
      <footer className="site-footer">
        <div className="container">Web 编程课程项目</div>
      </footer>
    </div>
  );
}
