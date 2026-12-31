// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { App } from '@/App';
import { accountApi } from '@/services/accountApi';
import * as http from '@/services/httpApi';

let root: Root | undefined;

function Address() {
  const { pathname, search } = useLocation();
  return createElement('output', { id: 'address' }, pathname + search);
}

async function visit(path: string, sessionStatus = 401) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(accountApi, 'session').mockRejectedValue(
    new http.ApiError(
      sessionStatus,
      sessionStatus === 401 ? 'LOGIN_REQUIRED' : 'SERVICE_UNAVAILABLE',
      '会话检查',
    ),
  );
  const read = vi.spyOn(http, 'getActivities').mockResolvedValue([]);
  const host = document.createElement('div');
  root = createRoot(host);
  await act(async () => {
    root?.render(
      createElement(
        MemoryRouter,
        { initialEntries: [path] },
        createElement(App),
        createElement(Address),
      ),
    );
  });
  return { host, read, url: host.querySelector('#address')?.textContent ?? '' };
}

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

test('访客大厅查询活动，空列表提示可重试且保留正式导航', async () => {
  const { host, read } = await visit('/');
  expect(read).toHaveBeenCalledOnce();
  expect(host.querySelector('main')?.textContent).toContain(
    '暂无公开活动，稍后可重新加载。',
  );
  const retry = host.querySelector('main button') as HTMLButtonElement;
  expect(retry.textContent).toBe('重新加载');
  await act(async () => retry.click());
  expect(read).toHaveBeenCalledTimes(2);
  expect(
    Array.from(host.querySelectorAll('header nav a'), (a) =>
      a.getAttribute('href'),
    ),
  ).toEqual(['/', '/schedule', '/organizer', '/me']);
  expect(host.querySelector('header .campus-logo')?.textContent).toBe(
    '荔园活动站',
  );
  expect(host.querySelector('header .demo-clock')).toBeNull();
  expect(host.querySelector('footer')).not.toBeNull();
});

test.each([
  '/schedule?view=inbox',
  '/organizer/new',
  '/organizer/a/checkin',
  '/tickets/a',
  '/?view=bookmarks',
])('未登录直接访问 %s 会保留可回跳地址', async (path) => {
  const { host, read, url } = await visit(path);
  const target = new URL(url, 'https://example.invalid');
  expect(target.pathname).toBe('/login');
  expect(target.searchParams.get('next')).toBe(path);
  expect(host.querySelector('main h1')?.textContent).toBe('登录');
  expect(read).not.toHaveBeenCalled();
});

test('会话服务暂时不可用时留在原页面，避免回退到本地数据', async () => {
  const { host, read, url } = await visit('/schedule', 503);
  expect(url).toBe('/schedule');
  expect(host.textContent).toContain('无法确认登录状态');
  expect(read).not.toHaveBeenCalled();
});

test('未知页面提示 404 并给出返回大厅的路径', async () => {
  const { host } = await visit('/not-a-page');
  expect(host.querySelector('main h1')?.textContent).toContain('404');
  expect(host.querySelector('main a')?.getAttribute('href')).toBe('/');
});
