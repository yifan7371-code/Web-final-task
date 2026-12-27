import { test, expect } from '../e2e/browser.ts';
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
  await page.getByText('查看举办周日程').click();
  const card = page.getByRole('article', { name: title });
  await expect(card).toContainText('正式报名');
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
  await page.reload();
  await expect(page.getByText(/当前日程中没有/)).toBeVisible();
  await expect(card).toHaveCount(0);
});
test('窄屏候补筛选，未交付通知不发请求、不伪造空列表', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const owner = await member(local);
  const id = await createEvent(owner, { title: '候补羽毛球' });
  await act(await member(local), id, command(1));
  const missing = [];
  page.on('request', (r) => {
    if (/\/api\/me\/(schedule|notifications)/.test(r.url()))
      missing.push(r.url());
  });
  await register(page);
  await page.goto(local + '/activities/' + id);
  await click(page, '加入候补');
  await page.getByText('查看举办周日程').click();
  const card = page.getByRole('article', { name: '候补羽毛球' });
  await expect(card).toContainText('候补第 1 位');
  await page.getByLabel('显示候补').uncheck();
  await expect(card).toHaveCount(0);
  await page.getByLabel('显示候补').check();
  await expect(card).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await submit(owner, id, edit(3, { capacity: 2 }));
  await click(page, '刷新日程');
  await expect(card).toContainText('正式报名');
  await expect(card).toContainText('无需签到');
  await page.getByRole('link', { name: '站内通知' }).click();
  await expect(page.getByRole('status')).toContainText('站内通知暂未开放');
  expect(missing).toEqual([]);
});

test('切换账号时丢弃迟到的本人日程，登录返回不泄露旧报名', async ({ page }) => {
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
    '**/api/activities',
    async (route) => {
      const result = await route.fetch();
      signal(
        (await result.json()).data.find((a) => a.id === id).participation
          .status,
      );
      await wait;
      await route.fulfill({ response: result }).catch(() => {});
    },
    { times: 1 },
  );
  try {
    await link.click();
    expect(await arrived).toBe('enrolled');
    await click(tab, '退出登录');
    await tab.waitForURL(local + '/');
    await expect(page).toHaveURL(/login\?next=%2Fschedule/);
    await register(tab);
    await expect(page).toHaveURL(/schedule\?activity=/);
  } finally {
    release();
  }
  await expect(page.getByText(/当前日程中没有/)).toBeVisible();
  await expect(page.getByText('旧账号的约球')).toHaveCount(0);
  await tab.close();
});
