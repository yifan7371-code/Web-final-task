// @vitest-environment jsdom

import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { App } from '@/App';
import * as api from '@/services/mockApi';
import { DEMO_USERS } from '@/services/seed';
import { readStoredSnapshot, STORE_STORAGE_KEY } from '@/services/storage';
import { MAX_COVER_BYTES } from '@/domain/validators';
import { MINUTE, NOW } from './fixtures';

const [liu] = DEMO_USERS;
const editClub = '/organizer/activity-club/edit';
let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  localStorage.clear();
  await api.resetDemoData(NOW);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function render(path: string) {
  await act(async () =>
    root.render(
      <StrictMode>
        <MemoryRouter initialEntries={[path]}>
          <App title="校园活动管理平台" />
        </MemoryRouter>
      </StrictMode>,
    ),
  );
}

function get<T extends HTMLElement = HTMLElement>(selector: string) {
  const node = container.querySelector<T>(selector);
  if (!node) throw new Error('找不到 ' + selector);
  return node;
}

function click(selector: string) {
  return act(async () => get(selector).click());
}

function fill(id: string, text: string) {
  const control = get<HTMLInputElement | HTMLTextAreaElement>('#' + id);
  return act(async () => {
    const proto = Object.getPrototypeOf(control);
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(control, text);
    control.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function submit() {
  return click('form button[type="submit"]');
}

async function fillBasics() {
  await fill('title', '  校园书会  ');
  await fill('location', '图书馆');
  await fill('description', '交换书籍');
}

test('管理台按发起人隔离，展开名单按队列顺序显示', async () => {
  await render('/organizer');
  expect(container.querySelectorAll('article')).toHaveLength(2);
  expect(get('main').textContent).not.toContain('篮球基础训练');
  const details = get<HTMLDetailsElement>('article:last-child details');
  await click('article:last-child summary');
  expect(details.open).toBe(true);
  expect(details.textContent).toMatch(/林子涵.*陈悦/);
});

test('没有本人活动时显示引导，发布入口可用', async () => {
  localStorage.setItem(
    STORE_STORAGE_KEY,
    JSON.stringify({ activities: [], enrollments: [], notifications: [] }),
  );
  await render('/organizer');
  expect(get('main').textContent).toContain('你还没有发起活动');
  await click('main a[href="/organizer/new"]');
  expect(get('h1').textContent).toBe('发布活动');
});

test.each([
  ['bad.id', '404 页面未找到'],
  ['unknown', '404 页面未找到'],
  ['activity-lecture', '只有活动发起者'],
])('直接访问编辑地址 %s 时拦截非法操作', async (id, message) => {
  await render('/organizer/' + id + '/edit');
  expect(get('main').textContent).toContain(message);
  expect(container.querySelector('form')).toBeNull();
});

test('已取消的活动重新打开编辑链接仍不可改', async () => {
  await api.cancelActivity('activity-club', '场地维护', liu, NOW);
  await render(editClub);
  expect(get('main').textContent).toContain('已取消');
  expect(container.querySelector('form')).toBeNull();
});

test('打开编辑页后模拟时间走到开场时刻，隐藏表单并说明原因', async () => {
  await render(editClub);
  const advance = Array.from(container.querySelectorAll('button')).find(
    (b) => b.textContent === '快进 1 小时',
  );
  if (!advance) throw new Error('缺少快进入口');
  for (let n = 0; n < 6; n++) await act(async () => advance.click());
  expect(get('main').textContent).toContain('已开始');
  expect(container.querySelector('form')).toBeNull();
});

test('切换发布者不会沿用上个身份的草稿和图片', async () => {
  await render('/organizer/new');
  await fillBasics();
  await click('button[aria-label="体育运动"]');
  const users = get<HTMLSelectElement>('.demo-user select');
  await act(async () => {
    users.value = 'xu-nan';
    users.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(get<HTMLInputElement>('#title').value).toBe('');
  expect(
    get('.cover-grid [aria-pressed="true"]').getAttribute('aria-label'),
  ).toBe('学术讲座');
});

test('发布后表单去除首尾空格，选中封面与标题替代文本一并保存', async () => {
  await render('/organizer/new');
  await fillBasics();
  await click('button[aria-label="社团文化"]');
  await submit();
  expect(get('main').textContent).toContain('《校园书会》已发布');
  expect(readStoredSnapshot()?.activities.at(-1)).toMatchObject({
    title: '校园书会',
    coverAlt: '校园书会',
    coverUrl: '/covers/club.svg',
    organizerId: liu.id,
  });
});

test('空白文字、过去时间、倒置区间和非法名额一起提示，未执行写入', async () => {
  await render('/organizer/new');
  await fill('title', '   ');
  await fill('location', '   ');
  await fill('description', '\n ');
  await fill('startTime', '2026-12-09T09:00');
  await fill('endTime', '2026-12-09T08:00');
  await fill('capacity', '1e2');
  await fill('waitlistLimit', '6');
  await submit();
  expect(container.querySelectorAll('form [aria-invalid="true"]')).toHaveLength(
    7,
  );
  expect(readStoredSnapshot()?.activities).toHaveLength(6);
});

test.each(['0', '1.5', '9007199254740992'])(
  '拒绝非正安全整数名额 %s',
  async (value) => {
    await render(editClub);
    await fill('capacity', value);
    await submit();
    expect(get('#capacity-help').textContent).toContain('正整数');
    expect(
      readStoredSnapshot()?.activities.find((a) => a.id === 'activity-club')
        ?.capacity,
    ).toBe(1);
  },
);

test('只用分钟回填会丢掉 35 秒，距开场 60 分 35 秒时扩容仍须成功递补', async () => {
  const base = NOW + 35_000;
  await api.resetDemoData(base);
  vi.setSystemTime(NOW + 15 * MINUTE);
  await render('/organizer/activity-tech/edit');
  await fill('capacity', '2');
  await submit();
  const after = readStoredSnapshot();
  expect(
    after?.activities.find((a) => a.id === 'activity-tech')?.startTime,
  ).toBe(base + 75 * MINUTE);
  expect(
    after?.enrollments.find(
      (r) => r.activityId === 'activity-tech' && r.userId === 'chen-yue',
    )?.status,
  ).toBe('enrolled');
  expect(after?.notifications.map((n) => n.type)).toEqual([
    'waitlist_promoted',
  ]);
});

test('写动作出错时保留草稿并恢复提交按钮，重试仅发布一条', async () => {
  vi.spyOn(api, 'createActivity').mockRejectedValueOnce(
    new Error('暂时不可用'),
  );
  await render('/organizer/new');
  await fillBasics();
  await submit();
  expect(get('[role="alert"]').textContent).toContain('请重试');
  expect(get<HTMLInputElement>('#location').value).toBe('图书馆');
  expect(get<HTMLButtonElement>('form [type="submit"]').disabled).toBe(false);
  await submit();
  expect(
    readStoredSnapshot()?.activities.filter((a) => a.title === '校园书会'),
  ).toHaveLength(1);
});

test('本地图片类型不符或超上限一个字节时阻止发布', async () => {
  await render('/organizer/new');
  await fillBasics();
  await click('.cover-sources button:last-child');
  const input = get<HTMLInputElement>('#cover-file');
  async function upload(type: string, size: number) {
    const file = new File([new Uint8Array(size)], 'test.png', { type });
    Object.defineProperty(input, 'files', {
      value: [file],
      configurable: true,
    });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  await upload('image/gif', 400);
  expect(get('#cover-error').textContent).toContain('仅支持');
  await upload('image/png', MAX_COVER_BYTES + 1);
  await submit();
  expect(get('#cover-error').textContent).toContain('超过 200 KB');
  expect(readStoredSnapshot()?.activities).toHaveLength(6);
});
