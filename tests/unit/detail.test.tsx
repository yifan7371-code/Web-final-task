// @vitest-environment jsdom

import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, afterEach, expect, test, vi } from 'vitest';
import { App } from '@/App';
import { SessionProvider } from '@/context/SessionContext';
import { StoreProvider, useStore } from '@/context/StoreContext';
import * as api from '@/services/mockApi';
import { DEMO_USERS } from '@/services/seed';
import { saveStoreSnapshot } from '@/services/storage';
import { activityInput, NOW } from './fixtures';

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
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function render(path: string) {
  await act(async () => {
    root.render(
      <StrictMode>
        <MemoryRouter initialEntries={[path]}>
          <App title="校园活动管理平台" />
        </MemoryRouter>
      </StrictMode>,
    );
  });
}

function element<T extends Element>(selector: string): T {
  const result = container.querySelector<T>(selector);
  if (!result) throw new Error(`缺少 ${selector}`);
  return result;
}

async function click(label: string) {
  const target = [...container.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === label,
  );
  if (!target) throw new Error(`缺少按钮 ${label}`);
  await act(async () => target.click());
}

async function user(id: string) {
  const label = [...container.querySelectorAll('label')].find(
    (l) => l.textContent === '演示用户',
  );
  const select = label?.control;
  if (!(select instanceof HTMLSelectElement))
    throw new Error('缺少演示用户下拉框');
  await act(async () => {
    select.value = id;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

test('详情展示完整图文、发起人、地点及两类可访问进度条', async () => {
  await render('/activities/activity-club');
  expect(element('h1').textContent).toBe('摄影社漫游校园');
  expect(element('main').textContent).toContain(
    '沿校园步道练习构图，结束后互评照片。',
  );
  expect(element('main').textContent).toContain('主教学楼南门');
  expect(element('main').textContent).toContain('柳一帆');
  expect(element('img').getAttribute('alt')).toContain('摄影社漫游校园');
  expect(
    [...container.querySelectorAll('progress')].map((p) => [p.value, p.max]),
  ).toEqual([
    [1, 1],
    [2, 3],
  ]);
});

test('实时候补名单按 FIFO 显示，报名和候补分别有明确空状态', async () => {
  await render('/activities/activity-club');
  expect(
    [...container.querySelectorAll('[aria-label="候补名单"] li')].map(
      (li) => li.textContent,
    ),
  ).toEqual([
    expect.stringContaining('林子涵'),
    expect.stringContaining('陈悦'),
  ]);
  await act(async () => element<HTMLAnchorElement>('a[href="/"]').click());
  await act(async () =>
    element<HTMLAnchorElement>(
      'a[href="/activities/activity-workshop"]',
    ).click(),
  );
  expect(element('main').textContent).toContain('暂无已报名人员');
  expect(element('main').textContent).toContain('暂无候补人员');
});

test('从详情报名后跳转日程仍看到该活动，返回后退出需确认', async () => {
  await render('/activities/activity-workshop');
  await click('立即报名');
  expect(element('main').textContent).toContain('报名成功');
  await act(async () =>
    element<HTMLAnchorElement>('main a[href="/schedule"]').click(),
  );
  expect(element('main').textContent).toContain('校园地图采集工作坊');
  await act(async () =>
    element<HTMLAnchorElement>(
      'main a[href="/activities/activity-workshop"]',
    ).click(),
  );
  await click('退出报名');
  expect(element('progress').getAttribute('value')).toBe('1');
  await click('确认退出');
  expect(element('progress').getAttribute('value')).toBe('0');
});

test('详情可候补并显示本人顺位，取消候补后恢复可候补状态', async () => {
  await render('/activities/activity-club');
  await click('排队候补');
  expect(element('main').textContent).toContain('候补第 3 位');
  await click('取消候补');
  expect(element('main').textContent).toContain('已取消候补');
  expect(
    [...container.querySelectorAll('button')].some(
      (b) => b.textContent === '排队候补',
    ),
  ).toBe(true);
});

test('冲突提示指出具体活动名并拦阻报名；更换用户不会保留他人反馈', async () => {
  await render('/activities/activity-sports');
  expect(element('main').textContent).toContain('校园讲坛：阅读与写作');
  expect(
    [...container.querySelectorAll('button')].some(
      (b) => b.textContent === '立即报名',
    ),
  ).toBe(false);
  await user('lin-zihan');
  await click('立即报名');
  expect(element('main').textContent).toContain('报名成功');
  await user('liu-yifan');
  expect(element('main').textContent).not.toContain('报名成功');
});

test('取消的活动高亮原因并关闭所有报名入口', async () => {
  await api.cancelActivity('activity-club', '下雨改期', DEMO_USERS[0], NOW);
  await render('/activities/activity-club');
  expect(element('[role="note"]').textContent).toContain('下雨改期');
  expect(element('main').textContent).toContain('已取消');
  expect(element('main').textContent).not.toContain('暂无已发布活动');
  expect(
    [...container.querySelectorAll('button')].some((b) =>
      ['立即报名', '排队候补'].includes(b.textContent ?? ''),
    ),
  ).toBe(false);
});

test.each(['not-exist', '%20', 'bad.id'])(
  '非法或不存在的 ID %s 友好显示 404',
  async (id) => {
    await render(`/activities/${id}`);
    expect(element('h1').textContent).toContain('404');
    expect(element<HTMLAnchorElement>('main a').getAttribute('href')).toBe('/');
  },
);

test('图片失败回退默认图，二次失败不继续修改 src', async () => {
  await render('/activities/activity-club');
  const img = element<HTMLImageElement>('img');
  await act(async () => img.dispatchEvent(new Event('error')));
  expect(img.getAttribute('src')).toBe('/covers/default.svg');
  await act(async () => img.dispatchEvent(new Event('error')));
  expect(img.getAttribute('src')).toBe('/covers/default.svg');
});

test('候补满员时给出原因，报名按钮置灰', async () => {
  const result = await api.fetchStoreSnapshot(NOW);
  if (!result.ok) throw new Error(result.error);
  saveStoreSnapshot({
    ...result.data,
    activities: result.data.activities.map((a) =>
      a.id === 'activity-club' ? { ...a, waitlistLimit: 2 } : a,
    ),
  });
  await render('/activities/activity-club');
  expect(element('main').textContent).toContain('候补名额已满');
  expect(element<HTMLButtonElement>('.detail-booking button').disabled).toBe(
    true,
  );
  expect(
    [...container.querySelectorAll('button')].some(
      (b) => b.textContent === '排队候补',
    ),
  ).toBe(false);
});

test('StoreContext 新建、编辑、取消动作共享快照并真实持久化', async () => {
  function WriteHarness() {
    const { snapshot, createActivity, updateActivity, cancelActivity } =
      useStore();
    expect(typeof createActivity).toBe('function');
    expect(typeof updateActivity).toBe('function');
    expect(typeof cancelActivity).toBe('function');
    const created = snapshot?.activities.find(
      (a) => a.title === 'Context 写动作验证',
    );
    return (
      <>
        <button
          onClick={() =>
            void createActivity(activityInput({ title: 'Context 写动作验证' }))
          }
        >
          新建
        </button>
        <button
          onClick={() =>
            void updateActivity(created?.id ?? '', { capacity: 2 })
          }
        >
          扩容
        </button>
        <button
          onClick={() => void cancelActivity(created?.id ?? '', '测试取消')}
        >
          取消
        </button>
        <output>
          {created ? `${created.capacity}/${created.status}` : '尚未新建'}
        </output>
      </>
    );
  }
  await act(async () =>
    root.render(
      <SessionProvider>
        <StoreProvider>
          <WriteHarness />
        </StoreProvider>
      </SessionProvider>,
    ),
  );
  await click('新建');
  expect(element('output').textContent).toBe('1/open');
  await click('扩容');
  expect(element('output').textContent).toBe('2/open');
  await click('取消');
  expect(element('output').textContent).toBe('2/cancelled');
  const snapshot = await api.fetchStoreSnapshot(NOW);
  expect(snapshot).toMatchObject({
    ok: true,
    data: {
      activities: expect.arrayContaining([
        expect.objectContaining({
          title: 'Context 写动作验证',
          status: 'cancelled',
          cancelReason: '测试取消',
        }),
      ]),
    },
  });
});

test('持久化的撞期跳过通知在通知中心有可读标题和原因', async () => {
  const result = await api.fetchStoreSnapshot(NOW);
  if (!result.ok) throw new Error(result.error);
  saveStoreSnapshot({
    ...result.data,
    notifications: [
      {
        id: 'skip-test',
        userId: DEMO_USERS[0].id,
        activityId: 'activity-club',
        type: 'waitlist_skipped_conflict',
        message: '因已报名活动撞期，本轮递补跳过，仍保留候补。',
        read: false,
        createdAt: NOW,
      },
    ],
  });
  await render('/schedule');
  expect(element('.notifications-panel').textContent).toContain('候补递补跳过');
  expect(element('.notifications-panel').textContent).toContain('仍保留候补');
});

test('活动已开始时显示原因并禁止报名或退出', async () => {
  vi.setSystemTime(NOW + 7 * 60 * 60 * 1000);
  await render('/activities/activity-club');
  expect(element('.detail-booking').textContent).toContain('活动已开始');
  expect(element<HTMLButtonElement>('.detail-booking button').disabled).toBe(
    true,
  );
});

test('数据读取失败显示错误，不将尚未加载的数据误判为 404', async () => {
  vi.spyOn(api, 'fetchStoreSnapshot').mockResolvedValue({
    ok: false,
    error: '离线读取失败，请重试。',
  });
  await render('/activities/activity-club');
  expect(element('[role="alert"]').textContent).toContain('离线读取失败');
  expect(element('h1').textContent).not.toContain('404');
});

test('详情写入异常给出错误反馈并保留报名入口', async () => {
  vi.spyOn(api, 'enrollOrWaitlist').mockRejectedValue(
    new Error('模拟 I/O 故障'),
  );
  await render('/activities/activity-workshop');
  await click('立即报名');
  expect(element('main').textContent).toContain(
    '活动数据暂时无法读取或保存，请重试。',
  );
  expect(element('progress').getAttribute('value')).toBe('0');
});
