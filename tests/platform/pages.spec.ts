import { expect, test } from '@playwright/test';

test('GitHub Pages 静态入口与直达书签可以独立刷新，不请求同域 API', async ({
  page,
}) => {
  const api: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/'))
      api.push(request.url());
  });
  await page.goto('./');
  await expect(page.getByLabel('演示用户')).toBeVisible();
  await expect(page.getByRole('heading', { name: '活动大厅' })).toBeVisible();
  await page.goto('./activities/activity-lecture/');
  await expect(page).toHaveURL(/#\/activities\/activity-lecture$/);
  await page.reload();
  await expect(
    page.getByRole('heading', { name: '校园讲坛：阅读与写作' }),
  ).toBeVisible();
  expect(api).toEqual([]);
});
