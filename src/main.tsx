import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from '@/App';
import '@/styles/tokens.css';
import '@/styles/base.css';
import '@/styles/layout.css';
import '@/styles/activities.css';

const root = document.getElementById('root');

if (!root) {
  throw new Error('缺少应用挂载节点 #root。');
}

const title = import.meta.env.VITE_APP_TITLE?.trim() || '校园活动管理平台';
document.title = title;

createRoot(root).render(
  <React.StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <App title={title} />
    </BrowserRouter>
  </React.StrictMode>,
);
