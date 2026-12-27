import { expect, test } from '../e2e/browser.ts';
import { register } from './browser-client.mjs';
import { device, local, sample } from '../../scripts/account-checks.mjs';
import { member } from '../../scripts/creation-checks.mjs';
import { createEvent } from '../../scripts/enrollment-checks.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const article = (page) => page.getByRole('article');

async function enter(page, id) {
  await page.goto(local + '/activities/' + id);
  await expect(article(page)).toBeVisible();
}

test('访客在两种活动详情先看到签到方式，登录后回到原活动', async ({ page }) => {
  const user = sample();
  await device(local)('POST', 'users', 201, user);
  await enter(page, 'pickup-basketball');
  await expect(article(page)).toContainText('无需签到');
  await expect(button(page, '报名')).toBeDisabled();
  await enter(page, 'campus-lecture');
  await expect(article(page)).toContainText('现场 6 位签到码');
  const login = article(page).getByRole('link', { name: '登录后报名' });
  await expect(login).toBeVisible();
  await login.click();
  await expect(page).toHaveURL(/\/login\?next=%2Factivities%2Fcampus-lecture$/);
  await page.locator('input[name="username"]').fill(user.username);
  await page.locator('input[name="password"]').fill(user.password);
  await button(page, '登录').click();
  await expect(page).toHaveURL(/\/activities\/campus-lecture$/);
  await expect(button(page, '报名')).toBeEnabled();
});

test('两账号争最后一席，409 刷新后由本人候补，确认退出后队首转正', async ({
  page,
  browser,
}) => {
  const id = await createEvent(
    await member(local),
    { title: 'B1 最后一席' },
    true,
  );
  const other = await browser.newPage({
    viewport: { width: 375, height: 812 },
  });
  try {
    await register(page);
    await register(other);
    await Promise.all([enter(page, id), enter(other, id)]);
    const writes = [];
    await page.route(
      '**/api/activities/' + id + '/enrollments',
      async (route) => {
        writes.push(route.request().postDataJSON().operation);
        await route.continue();
      },
    );
    await expect(button(page, '报名')).toBeEnabled();
    await button(page, '报名').evaluate((target) => {
      target.click();
      target.click();
    });
    await expect(article(page)).toContainText('本人已报名');
    expect(writes).toEqual(['enroll']);

    const secondWrites = [];
    await other.route(
      '**/api/activities/' + id + '/enrollments',
      async (route) => {
        secondWrites.push(route.request().postDataJSON().operation);
        await route.continue();
      },
    );
    await button(other, '报名').click();
    await expect(other.getByRole('alert')).toBeVisible();
    await expect(button(other, '加入候补')).toBeEnabled();
    await expect(article(other)).toContainText('候补 0/1');
    expect(secondWrites).toEqual(['enroll']);
    await button(other, '加入候补').click();
    await expect(article(other)).toContainText('本人候补第 1 位');
    expect(secondWrites).toEqual(['enroll', 'waitlist']);
    await other.getByRole('link', { name: '返回活动大厅' }).click();
    await expect(
      other.getByRole('article', { name: 'B1 最后一席' }),
    ).toContainText('本人候补第 1 位');

    await button(page, '退出报名').click();
    const confirmation = page.getByRole('group', { name: '确认退出' });
    await expect(confirmation).toContainText('B1 最后一席');
    await expect(confirmation).toContainText('正式报名');
    await button(page, '保留报名').click();
    await expect(article(page)).toContainText('本人已报名');
    await button(page, '退出报名').click();
    await button(page, '确认退出').click();
    await expect(article(page)).not.toContainText('本人已报名');
    await other.reload();
    const card = other.getByRole('article', { name: 'B1 最后一席' });
    await expect(card).toContainText('本人已报名');
    await card.getByRole('link', { name: 'B1 最后一席', exact: true }).click();
    await expect(article(other)).toContainText('本人已报名');
    await expect(article(other)).toContainText('候补 0/1');
  } finally {
    await other.close();
  }
});

test('提交后丢包时核对原请求，查询成功只重读详情', async ({ page }) => {
  const id = await createEvent(await member(local), { title: 'B1 核对回执' });
  await register(page);
  await enter(page, id);
  const writes = [];
  const receipts = [];
  await page.route(
    '**/api/activities/' + id + '/enrollments',
    async (route) => {
      writes.push(route.request().postDataJSON().requestId);
      const saved = await route.fetch();
      expect(saved.status()).toBe(201);
      await route.abort();
    },
  );
  await page.route(
    '**/api/activities/' + id + '/enrollments/requests/*',
    async (route) => {
      receipts.push(route.request().url().split('/').pop());
      if (receipts.length === 1) await route.abort();
      else await route.continue();
    },
  );
  await expect(button(page, '报名')).toBeEnabled();
  await button(page, '报名').click();
  await expect(article(page)).toContainText('结果待确认');
  await button(page, '核对上次操作').click();
  await expect(article(page)).toContainText('本人已报名');
  expect(writes).toHaveLength(1);
  expect(receipts).toEqual([writes[0], writes[0]]);
});
