import { Route, Routes } from 'react-router-dom';
import { AppHeader } from '@/components/AppHeader';
import { SessionProvider } from '@/context/SessionContext';
import { StoreProvider } from '@/context/StoreContext';
import { ActivityDetailPage } from '@/pages/ActivityDetailPage';
import { ActivityFormPage } from '@/pages/ActivityFormPage';
import { HallPage } from '@/pages/HallPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { OrganizerPage } from '@/pages/OrganizerPage';
import { SchedulePage } from '@/pages/SchedulePage';

interface AppProps {
  title: string;
}

export function App({ title }: AppProps) {
  return (
    <SessionProvider>
      <StoreProvider>
        <AppLayout title={title} />
      </StoreProvider>
    </SessionProvider>
  );
}

function AppLayout({ title }: AppProps) {
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        跳至主要内容
      </a>
      <AppHeader title={title} />
      <main className="container site-main" id="main-content" tabIndex={-1}>
        <Routes>
          <Route path="/" element={<HallPage />} />
          <Route path="/activities/:id" element={<ActivityDetailPage />} />
          <Route path="/schedule" element={<SchedulePage />} />
          <Route path="/organizer" element={<OrganizerPage />} />
          <Route path="/organizer/new" element={<ActivityFormPage />} />
          <Route path="/organizer/:id/edit" element={<ActivityFormPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </main>
      <footer className="site-footer">
        <div className="container">Web 编程课程项目</div>
      </footer>
    </div>
  );
}
