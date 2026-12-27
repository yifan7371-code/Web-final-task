import { test, expect } from '../e2e/browser';
import {
  activityForm,
  baseURL,
  button,
  field,
  finish,
  register,
  shot,
  unique,
} from './fixtures';
const headers = { Origin: baseURL };
test('T07 评论断网独立重试、纯文本与双方删除权限', async ({
  page,
  browser,
}) => {
  await register(page, '活动发起人');
  await activityForm(page, '留言测试 ' + unique());
  const url = await finish(page);
  const api = url.replace('/activities/', '/api/activities/') + '/comments';
  await page.goto(url);
  const comments = '.activity-comments';
  await expect(page.locator(comments)).toContainText('暂无评论');
  const text = '<script>window.example=true</script>';
  const draft = page.getByRole('textbox', { name: '发表评论', exact: true });
  await draft.fill('  ');
  await expect(button(page, '发表')).toBeDisabled();
  await draft.fill('字'.repeat(301));
  await expect(button(page, '发表')).toBeDisabled();
  await draft.fill(text);
  await button(page, '发表').evaluate((b) => {
    (b as HTMLButtonElement).click();
    (b as HTMLButtonElement).click();
  });
  await expect(page.locator(comments + ' li')).toHaveCount(1);
  await expect(page.locator(comments + ' li')).toContainText('发起人');
  await expect(page.locator(comments + ' li')).toContainText(text);
  await expect(page.locator(comments + ' script')).toHaveCount(0);
  const other = await browser.newPage({
    baseURL,
    viewport: { width: 375, height: 812 },
  });
  try {
    await other.goto(url);
    await expect(other.locator(comments)).toContainText(text);
    await expect(other.locator('textarea')).toHaveCount(0);
    await register(other, '留言同学');
    await other.route(api, (r) => r.abort(), { times: 1 });
    await other.goto(url);
    await expect(other.locator(comments)).toContainText('评论加载失败');
    await button(other, '报名').click();
    await expect(other.locator('article')).toContainText('本人已报名');
    await expect(other.locator('.participant-checkin')).toHaveCount(0);
    await shot(other, 'xunan-comment-offline', true);
    await other.locator(comments).getByText('重新加载').click();
    await expect(other.locator(comments)).toContainText(text);
    await expect(button(other, '删除评论')).toHaveCount(0);
    const message = other.getByRole('textbox', {
      name: '发表评论',
      exact: true,
    });
    await message.fill('好'.repeat(299) + '🌱');
    await button(other, '发表').click();
    await expect(other.locator(comments + ' li')).toHaveCount(2);
    await button(other, '删除评论').click();
    await button(other, '确认删除').click();
    await expect(other.locator(comments + ' li')).toHaveCount(1);
    // 服务端已保存，前端没收到回包，只重新读取，不自动重发。
    let attempts = 0;
    await other.route(api, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      attempts++;
      expect((await route.fetch()).status()).toBe(201);
      await route.abort();
    });
    await message.fill('请问集合时间？');
    await button(other, '发表').click();
    await expect(
      other.locator(comments + ' li').filter({ hasText: '请问集合时间？' }),
    ).toHaveCount(1);
    await expect(other.locator(comments)).toContainText('操作结果待确认');
    expect(attempts).toBe(1);
    await button(page, '刷新评论').click();
    await page
      .locator(comments + ' li')
      .filter({ hasText: '请问集合时间？' })
      .getByText('删除评论')
      .click();
    await button(page, '确认删除').click();
    await expect(page.locator(comments + ' li')).toHaveCount(1);
    expect(
      await other.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await activityForm(page, '冲突场次 ' + unique());
    await other.goto(await finish(page));
    await expect(other.getByRole('progressbar')).toHaveCount(2);
    await expect(other.locator('.detail-conflict a').first()).toHaveAttribute(
      'href',
      new URL(url).pathname,
    );
    await expect(button(other, '报名')).toHaveCount(0);
    await shot(other, 'xunan-conflict', true);
  } finally {
    await other.close();
  }
});

test('T08 正式报名填码、换码、幂等到场、撤销和补签同步', async ({
  page,
  browser,
}) => {
  await register(page, '签到发起人');
  await activityForm(page, '签到测试 ' + unique(), true);
  await field(page, 'capacity').fill('1');
  const url = await finish(page);
  const api = url.replace('/activities/', '/api/activities/');
  const [guest, waiting] = await Promise.all(
    [375, 1360].map((width) =>
      browser.newPage({ baseURL, viewport: { width, height: 812 } }),
    ),
  );
  try {
    await register(guest, '签到同学');
    await guest.goto(url);
    const box = guest.locator('.participant-checkin');
    await expect(button(guest, '报名')).toBeEnabled();
    await expect(box).toHaveCount(0);
    await button(guest, '报名').click();
    const input = guest.getByLabel('现场签到码', { exact: true });
    await input.fill('0123');
    await expect(button(guest, '确认签到')).toBeDisabled();
    await input.fill('000000');
    await button(guest, '确认签到').click();
    await expect(box).toContainText('尚未生成');
    await register(waiting, '候补同学');
    await waiting.goto(url);
    await button(waiting, '加入候补').click();
    await expect(waiting.locator('article')).toContainText('本人候补第 1 位');
    await expect(waiting.locator('.participant-checkin')).toHaveCount(0);
    async function generate() {
      const r = await page.request.post(api + '/checkin-code', {
        headers,
        data: {},
      });
      expect(r.status()).toBe(200);
      return (await r.json()).data.checkinCode as string;
    }
    const old = await generate(),
      code = await generate();
    const verify = (p: typeof guest) =>
      p.request.post(api + '/checkins', {
        headers,
        data: { method: 'code', code },
      });
    expect((await verify(waiting)).status()).toBe(403);
    await input.fill(old);
    await button(guest, '确认签到').click();
    await expect(box).toContainText('签到码无效');
    await shot(guest, 'xunan-wrong-code', true);
    await input.fill(code);
    await button(guest, '确认签到').click();
    await expect(box).toContainText('到场时间');
    await shot(guest, 'xunan-arrived', true);
    const board = async () =>
      (await (await page.request.get(api + '/checkins')).json()).data;
    const first = await board();
    expect(first.checkedIn).toBe(1);
    const { enrollmentId, checkedInAt } = first.items[0];
    expect((await (await verify(guest)).json()).data.checkedInAt).toBe(
      checkedInAt,
    );
    expect((await board()).checkedIn).toBe(1);
    await guest.reload();
    await expect(box).toContainText('到场时间');
    const revoked = await page.request.delete(
      api + '/checkins/' + enrollmentId,
      { headers, data: {} },
    );
    expect(revoked.status()).toBe(200);
    await button(guest, '刷新签到状态').click();
    await expect(input).toBeVisible();
    const manual = await page.request.post(api + '/checkins', {
      headers,
      data: { method: 'manual', enrollmentId },
    });
    expect(manual.status()).toBe(200);
    await button(guest, '刷新签到状态').click();
    await expect(box).toContainText('到场时间');
    expect(
      await guest.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  } finally {
    await guest.close();
    await waiting.close();
  }
});
