import { test, expect } from '../e2e/browser.ts';
import { watchOperations, pendingProbe } from '../creation/member-fixture.mjs';
import { register } from './browser-client.mjs';
import { local } from '../../scripts/account-checks.mjs';
import { member } from '../../scripts/creation-checks.mjs';
import { createEvent, act, command } from '../../scripts/enrollment-checks.mjs';
import { edit, submit, cancel } from '../../scripts/organizer-checks.mjs';

const click = (page, name) =>
  page.getByRole('button', { name, exact: true }).click();
const day = 86400000;
test('下周报名直达举办周，刷新、切周和改期后重新定位，取消释放时段', async ({
  page,
}) => {
  const owner = await member(local);
  const title = '跨周读书会';
  const startTime = Date.now() + 7 * day;
  const id = await createEvent(
    owner,
    { title, startTime, endTime: startTime + 3600000 },
    true,
  );
  await register(page);
  await page.goto(local + '/activities/' + id);
  await click(page, '报名');
  await expect(page.getByText('查看举办周日程')).toHaveCount(1);
  await page.getByText('查看举办周日程').click();
  const card = page.getByRole('article', { name: title });
  await expect(card.locator('.week-status')).toHaveText('已报名');
  await expect(card.getByRole('link', { name: '查看活动票' })).toHaveAttribute(
    'href',
    '/tickets/' + id,
  );
  await expect(card).toContainText('现场 6 位签到码');
  await expect(card).toBeFocused();
  await page.reload();
  await expect(card).toBeVisible();
  await click(page, '本周');
  await expect(card).toHaveCount(0);
  await click(page, '下一周');
  await expect(card).toBeVisible();
  await submit(
    owner,
    id,
    edit(2, {
      location: '图书馆东厅',
      startTime: startTime + 7 * day,
      endTime: startTime + 7 * day + 3600000,
    }),
  );
  await page.goto(local + '/schedule?activity=' + id);
  await expect(card).toContainText('图书馆东厅');
  await submit(owner, id, cancel(3));
  await click(page, '刷新日程');
  await expect(page.locator('.week-feedback')).toContainText('场馆临时维护');
  await expect(card).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('这周还没有活动')).toBeVisible();
  await expect(card).toHaveCount(0);
  await page.getByLabel('已取消').check();
  await expect(card).toBeFocused();
  await expect(card.locator('.week-status')).toHaveText('已取消');
  await expect(card).toContainText('场馆临时维护');
  await expect(card.getByRole('link', { name: '查看活动票' })).toHaveCount(0);
  await expect(card.getByRole('button')).toHaveCount(0);
  const rows = (
    await (await page.request.get(local + '/api/me/schedule')).json()
  ).data.items;
  expect(rows.filter((s) => s.id === id).map((s) => s.status)).toEqual([
    'cancelled_by_activity',
  ]);
});
test('窄屏候补筛选，递补后核对真实日程、通知与已读', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const owner = await member(local);
  const id = await createEvent(owner, { title: '候补羽毛球' });
  await act(await member(local), id, command(1));
  const seen = [];
  page.on('request', (r) => {
    if (/\/api\/me\/(schedule|notices|notifications)/.test(r.url()))
      seen.push(r.method() + ' ' + new URL(r.url()).pathname);
  });
  await register(page);
  await page.goto(local + '/activities/' + id);
  await click(page, '加入候补');
  await expect(page.getByText('查看举办周日程')).toHaveCount(1);
  await page.getByText('查看举办周日程').click();
  const card = page.getByRole('article', { name: '候补羽毛球' });
  await expect(card).toContainText('候补第 1 位');
  await page.getByLabel('候补中').uncheck();
  await expect(card).toHaveCount(0);
  await page.getByLabel('候补中').check();
  await expect(card).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await submit(owner, id, edit(3, { capacity: 2 }));
  await click(page, '刷新日程');
  await expect(card.locator('.week-status')).toHaveText('已报名');
  await expect(card.getByRole('link', { name: '查看活动票' })).toHaveAttribute(
    'href',
    '/tickets/' + id,
  );
  await expect(card).toContainText('无需签到');
  await page.getByRole('link', { name: '站内通知' }).click();
  await expect(page.locator('.notice-item.unread')).toContainText('候补转正');
  const saved = page.waitForResponse(
    (r) =>
      r.url().includes('/api/me/notices/') && r.request().method() === 'PATCH',
  );
  await page.getByRole('button', { name: '标为已读 · 候补羽毛球' }).click();
  const res = await saved;
  expect(res.status()).toBe(200);
  expect((await res.json()).data.unreadCount).toBe(0);
  await expect(page.locator('.notice-item.read')).toContainText('候补羽毛球');
  expect(seen).toContain('GET /api/me/schedule');
  expect(seen).toContain('GET /api/me/notices');
  expect(seen.filter((s) => s.startsWith('PATCH '))).toHaveLength(1);
  expect(seen.join()).not.toContain('/notifications');
});

test('切换账号时丢弃迟到的本人日程，登录返回不泄露旧报名', async ({ page }) => {
  await watchOperations(page);
  const id = await createEvent(await member(local), { title: '旧账号的约球' });
  await register(page);
  await page.goto(local + '/activities/' + id);
  await click(page, '报名');
  const link = page.getByText('查看举办周日程');
  await expect(link).toBeVisible();
  const tab = await page.context().newPage();
  await tab.goto(local + '/me');
  let signal, release;
  const arrived = new Promise((resolve) => {
    signal = resolve;
  });
  const wait = new Promise((resolve) => {
    release = resolve;
  });
  await page.route(
    '**/api/me/schedule',
    async (route) => {
      const result = await route.fetch();
      signal((await result.json()).data.items.find((a) => a.id === id).status);
      await wait;
      await route.fulfill({ response: result }).catch(() => {});
    },
    { times: 1 },
  );
  try {
    await link.click();
    expect(await arrived).toBe('enrolled');
    const aborted = await pendingProbe(page, local + '/api/me/schedule');
    await click(tab, '退出登录');
    await tab.waitForURL(local + '/');
    await expect(page).toHaveURL(/login\?next=%2Fschedule/);
    expect(await aborted()).toBe(true);
    await register(tab);
    await expect(page).toHaveURL(/schedule\?activity=/);
  } finally {
    release();
  }
  await expect(page.getByText(/未找到你在这场活动的报名记录/)).toBeVisible();
  await expect(page.getByText('旧账号的约球')).toHaveCount(0);
  await tab.close();
});
