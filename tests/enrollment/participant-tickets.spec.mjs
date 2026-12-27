import { test, expect } from '../e2e/browser.ts';
import { downloadText } from '../e2e/download.mjs';
import { local, device, sample } from '../../scripts/account-checks.mjs';
import { member } from '../../scripts/creation-checks.mjs';
import { createEvent, act, command } from '../../scripts/enrollment-checks.mjs';
import { submit, edit, cancel } from '../../scripts/organizer-checks.mjs';
import { register } from './browser-client.mjs';

// 每例使用独立场次，复用同一位发起人，减少整套回归的注册次数。
let owner;
test.beforeAll(async () => {
  owner = await member(local);
});
const click = (page, name) =>
  page.getByRole('button', { name, exact: true }).click();
test('无需签到的活动从日程打开票面、下载日历，退出后旧地址失效', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const id = await createEvent(owner, { title: '周末约球' });
  await register(page);
  const calls = [];
  page.on('request', (r) => {
    if (/\/api\/.*(ticket|checkin)/.test(r.url())) calls.push(r.url());
  });
  await page.goto(local + '/activities/' + id);
  await click(page, '报名');
  await page.getByText('查看举办周日程').click();
  await page.getByText('查看活动票').click();
  const ticket = local + '/tickets/' + id;
  await expect(page).toHaveURL(ticket);
  await page.reload();
  const face = page.getByRole('article', { name: '周末约球' });
  await expect(face).toContainText('模拟球场');
  await expect(face).toContainText('无需签到');
  await expect(face).not.toContainText(/缺席|未到场|签到码/);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const registration = await face.locator('.ticket-reference').innerText();
  expect(registration).toMatch(/^[a-zA-Z0-9_-]+$/);
  const body = await downloadText(page, 'activity-' + id + '.ics', () =>
    click(page, '导出日历 (.ics)'),
  );
  expect(body).not.toContain(registration);
  expect(body).not.toContain('试用同学');
  expect(body).toContain('SUMMARY:周末约球\r\n');
  expect(body).toContain('LOCATION:模拟球场');
  expect(body).not.toMatch(/token|enrollmentId|requestId|https?:/i);
  await page.goto(local + '/records');
  await expect(
    page.getByRole('listitem').filter({ hasText: '周末约球' }),
  ).toContainText('正式报名');
  await page.getByRole('link', { name: '到场足迹' }).click();
  await expect(page.getByRole('status')).toContainText('到场记录暂未接入');
  await expect(page.getByText('周末约球')).toHaveCount(0);
  expect(calls).toEqual([]);
  await page.goto(local + '/activities/' + id);
  await click(page, '退出报名');
  await click(page, '确认退出');
  await expect(
    page.getByRole('button', { name: '报名', exact: true }),
  ).toBeEnabled();
  await page.goto(ticket);
  await expect(page.getByText('当前没有这场活动的有效报名。')).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(0);
});
test('扫码活动候补无票，扩容转正显示开放安排，取消后刷新收起票面', async ({
  page,
}) => {
  const id = await createEvent(owner, { title: '星空讲座' }, true);
  await act(owner, id, command(1));
  await register(page);
  await page.goto(local + '/activities/' + id);
  await click(page, '加入候补');
  await page.getByText('查看举办周日程').click();
  await expect(page.getByRole('article')).toContainText('候补第 1 位');
  await expect(page.getByText('查看活动票')).toHaveCount(0);
  await page.goto(local + '/tickets/' + id);
  await expect(page.getByText(/候补第 1 位/)).toBeVisible();
  await expect(page.getByText(/导出日历/)).toHaveCount(0);
  await submit(owner, id, edit(3, { capacity: 2 }));
  await click(page, '刷新顺位');
  await expect(page.getByRole('article')).toContainText('现场扫码签到');
  await expect(page.getByRole('article')).toContainText('个人签到码暂未接入');
  await expect(page.getByRole('img', { name: '本人签到二维码' })).toHaveCount(
    0,
  );
  await submit(owner, id, cancel(4));
  await click(page, '刷新活动票');
  await expect(page.getByText('当前没有这场活动的有效报名。')).toBeVisible();
});

test('独立会话登录返回本人票面，另一账号访问相同地址不能取票', async ({
  page,
  browser,
}) => {
  const id = await createEvent(owner, { title: '跨设备活动票' });
  const user = sample();
  const first = device(local);
  await first('POST', 'users', 201, user);
  await act(first, id, command(1));
  const url = local + '/tickets/' + id;
  await page.goto(url);
  await expect(page).toHaveURL(/login\?next=%2Ftickets%2F/);
  await page.locator('input[name="username"]').fill(user.username);
  await page.locator('input[name="password"]').fill(user.password);
  await click(page, '登录');
  await expect(page).toHaveURL(url);
  await expect(page.getByRole('article')).toContainText('跨设备活动票');
  const other = await browser.newPage();
  try {
    await register(other);
    await other.goto(url);
    await expect(other.getByText('当前没有这场活动的有效报名。')).toBeVisible();
    await expect(other.getByText(/导出日历/)).toHaveCount(0);
  } finally {
    await other.close();
  }
  await page.goto(local + '/me');
  await click(page, '退出登录');
  await page.waitForURL(local + '/');
  await page.goto(url);
  await expect(page).toHaveURL(/login\?next=%2Ftickets%2F/);
  await expect(page.getByRole('article')).toHaveCount(0);
});
