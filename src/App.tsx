import { ParticipantTickets } from '@/pages/ParticipantTickets';
import { Route, Routes, useLocation } from 'react-router-dom';
import { useEffect, useRef } from 'react';
import { NoticeProvider } from '@/context/MemberNotices';
import { AccountProvider } from '@/context/AccountContext';
import { AccessPage, ProfilePage } from '@/pages/AccountPages';
import { PublicActivityQuery } from '@/components/PublicActivityQuery';
import { CampusBar, MemberOnly } from '@/components/campus/CampusBar';
import { ScheduleRecovery } from '@/components/ScheduleExit';
import { MemberSchedule } from '@/pages/MemberSchedule';
import { Discovery } from '@/pages/discovery/Discovery';
import { NotFoundPage } from '@/pages/NotFoundPage';

import { HostedList, ManageRoute } from '@/pages/hosting/Management';
import { Editor } from '@/pages/hosting/Editor.jsx';
import { CheckIn } from '@/pages/hosting/CheckIn';
import { Overview } from '@/pages/hosting/Overview';

export function App() {
  return (
    <AccountProvider>
      <NoticeProvider>
        <AppLayout />
      </NoticeProvider>
    </AccountProvider>
  );
}

function AppLayout() {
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
    <div className="app-shell campus">
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault();
          main.current?.focus();
          main.current?.scrollIntoView({ block: 'start' });
        }}
      >
        跳至主要内容
      </a>
      <CampusBar />
      <main
        ref={main}
        className="container site-main"
        id="main-content"
        tabIndex={-1}
      >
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
              path="/organizer/:id/checkin"
              element={
                <ManageRoute>
                  {(snapshot) => <CheckIn snapshot={snapshot} />}
                </ManageRoute>
              }
            />
            <Route path="/tickets/:eid" element={<ParticipantTickets />} />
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
          <Route path="/activities/:id" element={<PublicActivityQuery />} />
          <Route path="/login" element={<AccessPage />} />
          <Route path="/register" element={<AccessPage register />} />
          <Route path="/me" element={<ProfilePage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </main>
      <footer className="site-footer">
        <div className="container">Web 编程课程项目</div>
      </footer>
    </div>
  );
}
