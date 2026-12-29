// @vitest-environment jsdom

import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { App } from '@/App';
import * as mockApi from '@/services/mockApi';
import { DEMO_USERS } from '@/services/seed';
import { MINUTE, NOW } from './fixtures';

const [liu, , chen, lin] = DEMO_USERS;
let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  localStorage.clear();
  await mockApi.resetDemoData(NOW);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function renderPage(path: string) {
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

function selectElement<T extends Element>(
  selector: string,
  scope: ParentNode = container,
) {
  const element = scope.querySelector<T>(selector);
  if (!element) throw new Error(`页面中没有 ${selector}`);
  return element;
}

function labelledControl(labelText: string) {
  const label = Array.from(container.querySelectorAll('label')).find(
    (item) => item.textContent?.trim() === labelText,
  );
  if (!label?.control) throw new Error(`没有与“${labelText}”关联的控件`);
  return label.control;
}

async function click(target: HTMLElement) {
  await act(async () => target.click());
}

function button(label: string, scope: ParentNode = container) {
  const result = Array.from(scope.querySelectorAll('button')).find(
    (item) => item.textContent?.trim() === label,
  );
  if (!result) throw new Error(`没有“${label}”按钮`);
  return result;
}

async function choose(label: string, value: string) {
  const element = labelledControl(label);
  if (!(element instanceof HTMLSelectElement))
    throw new Error('控件应为下拉框。');
  await act(async () => {
    element.value = value;
    element.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function card(title: string, selector = '.activity-card') {
  const result = Array.from(container.querySelectorAll(selector)).find(
    (article) => article.querySelector('h3, h4')?.textContent === title,
  );
  if (!result) throw new Error(`没有“${title}”活动卡片`);
  return result;
}

test('大厅默认隐藏冲突，勾选后展示冲突活动及来源，重置恢复默认', async () => {
  await renderPage('/');
  const results = selectElement('.activity-results');
  expect(results.textContent).toContain('已自动隐藏 1 场时间冲突的活动');
  expect(results.textContent).not.toContain('篮球基础训练');

  await click(labelledControl('显示时间冲突的活动'));
  expect(card('篮球基础训练').textContent).toContain(
    '与已报名的《校园讲坛：阅读与写作》时间冲突',
  );
  expect(results.textContent).not.toContain('已自动隐藏');

  await click(button('重置筛选'));
  expect(results.textContent).not.toContain('篮球基础训练');
  expect(results.textContent).toContain('已自动隐藏 1 场时间冲突的活动');
});

test('大厅切换用户即更新冲突结果，分类与关键词可组合筛选', async () => {
  await renderPage('/');
  await choose('演示用户', lin.id);
  const results = selectElement('.activity-results');
  expect(card('篮球基础训练')).toBeDefined();
  expect(results.textContent).not.toContain('已自动隐藏');
  await choose('活动分类', 'tech');
  expect(results.textContent).not.toContain('篮球基础训练');
  expect(card('Web 可访问性分享')).toBeDefined();
  const query = labelledControl('搜索活动');
  if (!(query instanceof HTMLInputElement))
    throw new Error('搜索控件应为输入框。');
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )?.set?.call(query, '创新工坊');
    query.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(card('校园地图采集工作坊')).toBeDefined();
  expect(results.textContent).not.toContain('Web 可访问性分享');
});

test('在大厅报名、确认退出、排队候补和取消候补后同步人数与反馈', async () => {
  await renderPage('/');
  const main = selectElement('main');
  const workshop = card('校园地图采集工作坊');
  await click(button('立即报名', workshop));
  expect(workshop.textContent).toContain('已报名');
  expect(workshop.textContent).toContain('1/16');
  expect(main.textContent).toContain('报名成功');
  await click(
    button('关闭提示', selectElement('.activity-results > .action-feedback')),
  );
  expect(main.textContent).not.toContain('报名成功');
  expect(workshop.textContent).toContain('1/16');

  await click(button('退出报名', workshop));
  expect(workshop.textContent).toContain('1/16');
  await click(button('保留报名', workshop));
  expect(workshop.querySelector('.withdraw-confirmation')).toBeNull();
  await click(button('退出报名', workshop));
  await click(button('确认退出', workshop));
  expect(workshop.textContent).toContain('0/16');
  expect(main.textContent).toContain('已退出报名');

  const club = card('摄影社漫游校园');
  await click(button('排队候补', club));
  expect(club.textContent).toContain('候补第 3 位');
  expect(club.textContent).toContain('3/3');
  expect(main.textContent).toContain('已加入候补队列');
  await click(button('取消候补', club));
  expect(club.textContent).toContain('2/3');
  expect(main.textContent).toContain('已取消候补');
});

test('封面请求失败后切换到内置默认图，替代文字保留', async () => {
  await renderPage('/');
  const image = selectElement<HTMLImageElement>(
    'img',
    card('校园讲坛：阅读与写作'),
  );
  const alt = image.alt;
  expect(image.getAttribute('src')).toBe('/covers/lecture.svg');
  await act(async () => image.dispatchEvent(new Event('error')));
  expect(image.getAttribute('src')).toBe('/covers/default.svg');
  expect(image.alt).toBe(alt);
});

test('大厅标题区只保留文字，已取消活动不再出现在列表中', async () => {
  await mockApi.cancelActivity('activity-club', '场地维修', liu, NOW);
  await renderPage('/');

  const intro = selectElement('.hall-intro');
  expect(intro.querySelector('h1')?.textContent).toBe('活动大厅');
  expect(intro.querySelector('img')).toBeNull();
  const results = selectElement('.activity-results');
  expect(results.textContent).not.toContain('摄影社漫游校园');
  expect(results.textContent).not.toContain('场地维修');
  expect(card('Web 可访问性分享')).toBeDefined();
});

test('快进 20 分钟触发清退，当前用户的通知与导航计数同步', async () => {
  await renderPage('/');
  await choose('演示用户', chen.id);
  const scheduleLink = selectElement<HTMLAnchorElement>(
    'nav a[href="/schedule"]',
  );
  expect(scheduleLink.querySelector('.unread-count')).toBeNull();
  await click(button('快进 20 分钟'));
  expect(selectElement<HTMLTimeElement>('.clock-reading time').dateTime).toBe(
    new Date(NOW + 20 * MINUTE).toISOString(),
  );
  expect(scheduleLink.querySelector('.unread-count')?.textContent).toBe('1');

  await click(scheduleLink);
  const notifications = selectElement('.notifications-panel');
  expect(notifications.textContent).toContain('候补自动取消');
  expect(notifications.textContent).toContain('Web 可访问性分享');
  await click(button('标为已读', notifications));
  expect(notifications.querySelector('[data-read="true"]')).not.toBeNull();
  expect(scheduleLink.querySelector('.unread-count')).toBeNull();
  await click(button('快进 1 小时'));
  expect(selectElement<HTMLTimeElement>('.clock-reading time').dateTime).toBe(
    new Date(NOW + 80 * MINUTE).toISOString(),
  );
  await click(button('恢复当前时间'));
  expect(selectElement<HTMLTimeElement>('.clock-reading time').dateTime).toBe(
    new Date(NOW).toISOString(),
  );
  expect(notifications.textContent).toContain('候补自动取消');
});

test('快进清退后重置，恢复当前时间和种子候补', async () => {
  await renderPage('/');
  await choose('演示用户', chen.id);
  const reading = selectElement('.clock-reading');
  const technology = card('Web 可访问性分享');
  expect(technology.textContent).toContain('候补第 1 位');

  await click(button('快进 20 分钟'));
  expect(reading.textContent).toContain('模拟时间');
  expect(technology.textContent).not.toContain('候补第 1 位');
  expect(selectElement('nav .unread-count').textContent).toBe('1');

  await click(button('重置演示数据'));
  expect(reading.textContent).toContain('当前时间');
  expect(selectElement<HTMLTimeElement>('time', reading).dateTime).toBe(
    new Date(NOW).toISOString(),
  );
  expect(technology.textContent).toContain('候补第 1 位');
  expect(container.querySelector('nav .unread-count')).toBeNull();

  const result = await mockApi.fetchStoreSnapshot(NOW);
  expect(result).toMatchObject({
    ok: true,
    data: {
      activities: expect.arrayContaining([
        expect.objectContaining({
          id: 'activity-tech',
          startTime: NOW + 75 * MINUTE,
        }),
      ]),
    },
  });
});

test('顶栏重置提示可手动关闭，切换用户或操作时钟也会清掉它', async () => {
  await renderPage('/');
  const tools = selectElement('.demo-tools');
  const feedback = selectElement('.action-feedback', tools);
  const reset = button('重置演示数据', tools);

  await click(reset);
  expect(feedback.textContent).toContain('演示数据已重置');
  await click(button('关闭提示', feedback));
  expect(feedback.textContent).toBe('');

  await click(reset);
  await choose('演示用户', chen.id);
  expect(feedback.textContent).toBe('');

  for (const label of ['快进 20 分钟', '快进 1 小时', '恢复当前时间']) {
    await click(reset);
    expect(feedback.textContent).toContain('演示数据已重置');
    await click(button(label, tools));
    expect(feedback.textContent).toBe('');
  }
});

test('一周日程默认隐藏已取消活动，支持手动查看、切周与取消候补', async () => {
  await mockApi.enrollOrWaitlist('activity-sports', chen, NOW);
  await mockApi.cancelActivity('activity-club', '场地维修', liu, NOW);
  await renderPage('/schedule');
  await choose('演示用户', chen.id);
  const grid = selectElement('.weekly-grid');
  const range = selectElement('.schedule-toolbar h2');
  const currentRange = range.textContent;
  expect(grid.querySelectorAll('.schedule-day')).toHaveLength(7);
  expect(card('篮球基础训练', '.schedule-card').textContent).toContain(
    '已报名',
  );
  expect(grid.textContent).not.toContain('摄影社漫游校园');
  await click(labelledControl('显示已取消活动'));
  expect(card('摄影社漫游校园', '.schedule-card').textContent).toContain(
    '取消原因：场地维修',
  );
  expect(grid.textContent).not.toContain('Web 可访问性分享');

  await click(labelledControl('显示候补中活动'));
  expect(card('Web 可访问性分享', '.schedule-card').textContent).toContain(
    '候补第 1 位',
  );
  await click(labelledControl('显示已取消活动'));
  expect(grid.textContent).not.toContain('摄影社漫游校园');
  await click(button('下一周'));
  expect(range.textContent).not.toBe(currentRange);
  expect(grid.textContent).not.toContain('篮球基础训练');
  await click(button('上一周'));
  expect(range.textContent).toBe(currentRange);
  const waitlistCard = card('Web 可访问性分享', '.schedule-card');
  await click(button('取消候补', waitlistCard));
  expect(grid.textContent).not.toContain('Web 可访问性分享');
  const feedback = selectElement('.schedule-section > .action-feedback');
  expect(feedback.textContent).toContain('已取消候补');
  await click(button('关闭提示', feedback));
  expect(feedback.textContent).toBe('');
});

test('全部已读只更新当前用户，重置演示数据恢复种子状态', async () => {
  await mockApi.cancelActivity('activity-club', '改期', liu, NOW);
  await mockApi.cancelActivity(
    'activity-volunteer',
    '停电',
    DEMO_USERS[1],
    NOW,
  );
  await renderPage('/schedule');
  await choose('演示用户', chen.id);
  const scheduleLink = selectElement<HTMLAnchorElement>(
    'nav a[href="/schedule"]',
  );
  expect(scheduleLink.querySelector('.unread-count')?.textContent).toBe('2');
  await click(button('全部已读'));
  expect(
    selectElement('.notifications-panel').querySelectorAll(
      '[data-read="true"]',
    ),
  ).toHaveLength(2);
  expect(scheduleLink.querySelector('.unread-count')).toBeNull();

  await choose('演示用户', lin.id);
  expect(scheduleLink.querySelector('.unread-count')?.textContent).toBe('2');
  await click(button('重置演示数据'));
  expect(scheduleLink.querySelector('.unread-count')).toBeNull();
  expect(selectElement('.notifications-panel').textContent).toContain(
    '暂无通知',
  );
  expect(selectElement('.demo-tools .action-feedback').textContent).toContain(
    '演示数据已重置',
  );
});
