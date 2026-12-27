import { test, expect } from '../e2e/browser';
import {
  activityForm,
  baseURL,
  button,
  field,
  finish,
  link,
  register,
  samplePicture,
  shot,
  unique,
} from './fixtures';

test('T08 本地共享库：带图发布，两账号同时抢一席，主动候补、退出递补与名单同步', async ({
  page,
  browser,
}) => {
  const title = '湖畔观察课 ' + unique();
  await register(page, '课程发起人');
  await activityForm(page, title, true, 48);
  await field(page, 'capacity').fill('1');
  await field(page, 'waitlistLimit').fill('1');
  await field(page, 'cover').setInputFiles(await samplePicture(page));
  const url = await finish(page);
  await expect(page.getByText('封面已上传并核对')).toBeVisible();
  await link(page, '管理本场活动').click();
  const contexts = await Promise.all(
    [0, 1].map(() => browser.newContext({ baseURL, locale: 'zh-CN' })),
  );
  const visitors = await Promise.all(contexts.map((c) => c.newPage()));
  const names = ['甲同学', '乙同学'];
  try {
    await Promise.all(
      visitors.map(async (p, i) => {
        await register(p, names[i]);
        await p.goto(url);
        await expect(p.locator('article img')).toHaveAttribute(
          'src',
          /cover\?v=1$/,
        );
        await expect(p.locator('article')).toContainText('现场扫码签到');
        await expect(button(p, '报名')).toBeEnabled();
      }),
    );
    const responses = visitors.map((p) =>
      p.waitForResponse(
        (r) =>
          r.url().endsWith('/enrollments') && r.request().method() === 'POST',
      ),
    );
    await Promise.all(visitors.map((p) => button(p, '报名').click()));
    const replies = await Promise.all(responses);
    const codes = replies.map((r) => r.status());
    expect(codes.filter((n) => n === 409)).toHaveLength(1);
    expect(codes.filter((n) => n === 201 || n === 200)).toHaveLength(1);
    const loser = codes.indexOf(409);
    const second = visitors[loser],
      first = visitors[1 - loser];
    await expect(first.locator('article')).toContainText('本人已报名');
    await expect(button(second, '加入候补')).toBeEnabled();
    await expect(second.locator('article')).toContainText('候补 0/1');
    await button(second, '加入候补').click();
    await expect(second.locator('article')).toContainText('本人候补第 1 位');
    await button(page, '刷新名单').click();
    await expect(page.locator('.roster-lines')).toContainText('候补第 1 位');
    await shot(page, 'queue');
    await button(first, '退出报名').click();
    await expect(first.getByRole('group', { name: '确认退出' })).toContainText(
      title,
    );
    await button(first, '确认退出').click();
    await expect(first.locator('article')).toContainText('已退出本场活动');
    await button(second, '刷新活动状态').click();
    await expect(second.locator('article')).toContainText('本人已报名');
    await button(page, '刷新名单').click();
    await expect(page.locator('.roster-lines li')).toHaveCount(1);
    await expect(page.locator('.roster-lines')).toContainText(names[loser]);
    await expect(page.locator('.roster-lines')).toContainText('正式报名');
    await shot(page, 'promoted');
    console.log('候补递补实测', codes.join('/'), url.split('/').pop());
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});
