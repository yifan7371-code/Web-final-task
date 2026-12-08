// @vitest-environment jsdom

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { expect, test } from 'vitest';
import { App } from '@/App';

function renderRoute(path: string) {
  const container = document.createElement('div');
  const root = createRoot(container);
  flushSync(() => {
    root.render(
      createElement(
        MemoryRouter,
        { initialEntries: [path] },
        createElement(App, { title: '校园活动管理平台' }),
      ),
    );
  });
  return { container, unmount: () => root.unmount() };
}

test('活动大厅渲染语义化布局和四个核心导航入口', () => {
  const { container, unmount } = renderRoute('/');

  try {
    expect(container.querySelector('main h1')?.textContent).toBe('活动大厅');
    expect(container.querySelector('footer')).not.toBeNull();
    const links = container.querySelectorAll('header nav a');
    expect(Array.from(links, (link) => link.getAttribute('href'))).toEqual([
      '/',
      '/schedule',
      '/organizer',
      '/organizer/new',
    ]);
  } finally {
    unmount();
  }
});

test('活动详情通过动态路由参数显示活动编号', () => {
  const { container, unmount } = renderRoute('/activities/demo-01');

  try {
    expect(container.querySelector('main h1')?.textContent).toBe('活动详情');
    expect(container.querySelector('main dd')?.textContent).toBe('demo-01');
  } finally {
    unmount();
  }
});

test('详情页和编辑页高亮所属入口，发布页只高亮发布入口', () => {
  const cases = [
    { path: '/activities/demo-01', activePath: '/' },
    { path: '/organizer/demo-01/edit', activePath: '/organizer' },
    { path: '/organizer/new', activePath: '/organizer/new' },
  ];

  for (const { path, activePath } of cases) {
    const { container, unmount } = renderRoute(path);

    try {
      const currentLinks = container.querySelectorAll(
        'header nav a[aria-current="page"]',
      );
      expect(
        Array.from(currentLinks, (link) => link.getAttribute('href')),
        path,
      ).toEqual([activePath]);
    } finally {
      unmount();
    }
  }
});
