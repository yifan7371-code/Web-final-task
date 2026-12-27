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

test('T04 本地共享库：带图发布，两账号同时抢一席，主动候补、退出递补与名单同步', async ({
  page,
  browser,
}) => {
  const title = '湖畔观察课 ' + unique();
  await register(page, '课程发起人');
  await activityForm(page, title, true, 48);
  await field(page, 'capacity').fill('1');
  await field(page, 'waitlistLimit').fill('2');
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
        await expect(p.locator('article')).toContainText('现场 6 位签到码');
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
    await expect(second.locator('article')).toContainText('候补 0/2');
    await expect(second.locator('.participant-checkin')).toHaveCount(0);
    await shot(second, 'xunan-409', true);
    await button(second, '加入候补').click();
    await expect(second.locator('article')).toContainText('本人候补第 1 位');
    await button(page, '刷新名单').click();
    await expect(page.locator('.roster-lines')).toContainText('候补第 1 位');
    const entry = page
      .locator('.roster-lines li')
      .filter({ hasText: names[loser] })
      .locator('.roster-person .c-muted');
    const registration = (await entry.innerText()).replace(/^报名编号\s*/, '');
    expect(registration).toMatch(/^[A-Za-z0-9_-]+$/);
    await expect(link(second, '查看活动票')).toHaveCount(0);
    await expect(link(first, '查看活动票')).toBeVisible();
    const originalTicket = await link(first, '查看活动票').getAttribute('href');
    expect(originalTicket).toBe('/tickets/' + url.split('/').pop());
    await shot(page, 'queue');
    await button(first, '退出报名').click();
    await expect(first.getByRole('group', { name: '确认退出' })).toContainText(
      title,
    );
    await button(first, '确认退出').click();
    await expect(first.locator('article')).toContainText('已退出本场活动');
    await button(second, '刷新活动状态').click();
    await expect(second.locator('article')).toContainText('本人已报名');
    await expect(
      second.getByLabel('现场签到码', { exact: true }),
    ).toBeVisible();
    await expect(first.locator('.participant-checkin')).toHaveCount(0);
    await button(page, '刷新名单').click();
    await expect(page.locator('.roster-lines li')).toHaveCount(1);
    await expect(page.locator('.roster-lines')).toContainText(names[loser]);
    await expect(page.locator('.roster-lines')).toContainText('正式报名');
    await expect(entry).toContainText(registration);
    await shot(page, 'promoted');

    // 同一活动链接按本人资格取票。退出者失去票面，转正者沿用候补编号。
    await first.goto(originalTicket!);
    await expect(first.getByText('当前没有这场活动的有效报名。')).toBeVisible();
    await expect(first.locator('.ticket-reference')).toHaveCount(0);
    await link(second, '返回活动大厅').click();
    const card = second.getByRole('article', { name: title, exact: true });
    await card
      .getByRole('link', { name: '查看日程：' + title, exact: true })
      .click();
    const selected = second
      .getByRole('article', { name: title, exact: true })
      .first();
    await expect(selected).toBeFocused();
    await expect(selected.locator('.week-status')).toHaveText('已报名');
    await expect(
      selected.getByRole('link', { name: '查看活动票' }),
    ).toHaveAttribute('href', originalTicket!);
    await selected.getByRole('link', { name: '查看活动票' }).click();
    await expect(second).toHaveURL(baseURL + originalTicket);
    await expect(second.locator('.ticket-reference')).toHaveText(registration);
    await expect(second.locator('.participant-ticket header')).toContainText(
      names[loser],
    );
    await expect(
      second.getByRole('img', { name: '本人签到二维码' }),
    ).toHaveCount(0);
    await shot(second, 'promoted-ticket');
    console.log('候补递补实测', codes.join('/'), url.split('/').pop());
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});
