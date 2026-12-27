import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, HashRouter } from 'react-router-dom';
import { App } from '@/App';
import { recordRender } from '@/dev/renderProfile';
import '@/styles/tokens.css';
import '@/styles/base.css';
import '@/styles/layout.css';
import '@/styles/activities.css';
import '@/styles/detail.css';
import '@/styles/detail-organizer.css';
import '@/styles/public-query.css';
import '@/styles/account.css';
import '@/styles/campus.css';
import '@/styles/discovery.css';
import '@/styles/hosting.css';
import '@/styles/member.css';

const root = document.getElementById('root');

if (!root) {
  throw new Error('缺少应用挂载节点 #root。');
}

const title = import.meta.env.VITE_APP_TITLE?.trim() || '校园活动管理平台';
document.title = title;

const app = <App title={title} />;
const application = (
  <React.StrictMode>
    {import.meta.env.MODE === 'pages' ? (
      <HashRouter>{app}</HashRouter>
    ) : (
      <BrowserRouter basename={import.meta.env.BASE_URL}>{app}</BrowserRouter>
    )}
  </React.StrictMode>
);

const profiling =
  import.meta.env.DEV &&
  new URLSearchParams(location.search).get('profile') === '1';
createRoot(root).render(
  profiling ? (
    <React.Profiler id="campus-app" onRender={recordRender}>
      {application}
    </React.Profiler>
  ) : (
    application
  ),
);
