import { test, expect } from '../e2e/browser';

test('正式入口只使用同源接口，搜索无结果可恢复，键盘能跳到正文', async ({
  page,
}) => {
  const list = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/activities',
  );
  await page.goto('/');
  const response = await list;
  expect(response.ok()).toBeTruthy();
  expect(new URL(response.url()).origin).toBe(new URL(page.url()).origin);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    '发现校园活动',
  );
  await expect(page.getByRole('group', { name: '模拟时钟' })).toHaveCount(0);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: '跳至主要内容' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  const search = page.getByRole('searchbox', { name: '搜索活动' });
  await search.fill('本地复核空结果_不会匹配的关键词');
  await expect(page.getByText('没有符合条件的活动。')).toBeVisible();
  await search.clear();
  await expect(
    page.getByRole('article', { name: '周六篮球约球', exact: true }),
  ).toBeVisible();
});

test('访客直达或刷新日程、管理和活动详情，登录保留回跳，未知接口返回 JSON', async ({
  page,
  request,
}) => {
  for (const path of ['/schedule?view=inbox', '/organizer/new', '/me']) {
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    await expect(
      page.getByRole('heading', { name: '登录', exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole('heading', { name: '登录', exact: true }),
    ).toBeVisible();
    expect(new URL(page.url()).searchParams.get('next')).toBe(path);
  }
  await page.goto('/activities/pickup-basketball');
  await page.reload();
  await expect(
    page.getByRole('heading', { name: '周六篮球约球', exact: true }),
  ).toBeVisible();
  const missing = await request.get('/api/not-a-route');
  expect(missing.status()).toBe(404);
  expect(missing.headers()['content-type']).toContain('application/json');
  expect((await missing.json()).code).toBe('API_NOT_FOUND');
});
