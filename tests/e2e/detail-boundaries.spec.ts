import { expect, test } from './browser';
import type { Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

const evidence = process.env.EVIDENCE_DIR || '.local/evidence/manual';

async function capture(page: Page, name: string) {
  await mkdir(`${evidence}/screenshots`, { recursive: true });
  await page.screenshot({
    path: `${evidence}/screenshots/${name}.png`,
    fullPage: true,
  });
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-11T07:00:00.000Z'));
});

test('详情确认退出先聚焦保留按钮，取消后焦点返回触发器且名额不变', async ({
  page,
}) => {
  await page.goto('/activities/activity-club');
  await page.getByLabel('演示用户', { exact: true }).selectOption('xu-nan');
  const withdraw = page.getByRole('button', { name: '退出报名', exact: true });
  await withdraw.focus();
  await page.keyboard.press('Enter');
  const keep = page.getByRole('button', { name: '保留报名', exact: true });
  await expect(keep).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(
    page.getByRole('button', { name: '确认退出', exact: true }),
  ).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(withdraw).toBeFocused();
  await expect(
    page.getByRole('progressbar', { name: '报名人数 1/1', exact: true }),
  ).toHaveAttribute('value', '1');
  await expect(page.getByRole('group', { name: '确认退出报名' })).toHaveCount(
    0,
  );
});

test('真实图片请求失败回退内置封面，并保留替代文本', async ({ page }) => {
  await page.route('**/covers/club.svg', (route) => route.abort());
  await page.goto('/activities/activity-club');
  const image = page.getByRole('img', { name: '《摄影社漫游校园》活动封面' });
  await expect(image).toHaveAttribute('src', '/covers/default.svg');
  expect(
    await image.evaluate(
      (img: HTMLImageElement) => img.complete && img.naturalWidth > 0,
    ),
  ).toBe(true);
  await capture(page, '06-cover-fallback');
});

test('浏览器时钟恰到开场前 60 分钟，刷新即清退候补并仅告知一次', async ({
  page,
}) => {
  await page.goto('/activities/activity-tech');
  await page.getByLabel('演示用户', { exact: true }).selectOption('chen-yue');
  await expect(page.locator('.detail-personal-state')).toContainText(
    '候补第 1 位',
  );
  await page.clock.setFixedTime(new Date('2026-12-11T07:15:00.000Z'));
  await page.reload();
  await page.getByLabel('演示用户', { exact: true }).selectOption('chen-yue');
  await expect(
    page.getByRole('region', { name: '候补名单', exact: true }),
  ).toContainText('暂无候补人员');
  await page
    .getByRole('link', { name: '查看我的一周日程', exact: true })
    .click();
  await expect(page.locator('.notification-item')).toHaveCount(1);
  await page.reload();
  await page.getByLabel('演示用户', { exact: true }).selectOption('chen-yue');
  await expect(page.locator('.notification-item')).toHaveCount(1);
  await expect(page.locator('.notifications-panel')).toContainText(
    '候补自动取消',
  );
});

test('取消后的详情、日程与冲突释放展示（API 准备状态，非取消按钮 E2E）', async ({
  page,
}) => {
  await page.goto('/');
  await expect(
    page.getByRole('link', { name: '校园讲坛：阅读与写作', exact: true }),
  ).toBeVisible();
  await page.evaluate(async () => {
    const path = '/src/services/mockApi.ts';
    const api: typeof import('../../src/services/mockApi') = await import(path);
    const result = await api.cancelActivity(
      'activity-lecture',
      '因降雨取消',
      { id: 'xu-nan', name: '徐楠' },
      Date.now(),
    );
    if (!result.ok) throw new Error(result.error);
  });
  await page.goto('/activities/activity-lecture');
  await expect(page.getByRole('note')).toContainText('因降雨取消');
  await expect(page.locator('.detail-booking button')).toBeDisabled();
  await expect(
    page.getByRole('region', { name: '已报名名单', exact: true }),
  ).toContainText('暂无已报名人员');
  await capture(page, '07-cancelled-detail');
  await page
    .getByRole('link', { name: '查看我的一周日程', exact: true })
    .click();
  await expect(page.locator('.notifications-panel')).toContainText(
    '因降雨取消',
  );
  const history = page.locator(
    '.schedule-card[data-state="cancelled_by_activity"]',
  );
  const showCancelled = page.getByLabel('显示已取消活动');
  await expect(showCancelled).not.toBeChecked();
  await expect(history).toHaveCount(0);
  await showCancelled.check();
  await expect(history).toContainText('校园讲坛：阅读与写作');
  await showCancelled.uncheck();
  await expect(history).toHaveCount(0);
  await page.getByRole('link', { name: '活动大厅', exact: true }).click();
  await expect(
    page.getByRole('link', { name: '篮球基础训练', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: '校园讲坛：阅读与写作', exact: true }),
  ).toHaveCount(0);
});

test('扩容后的详情进度与 FIFO 名单一致（API 准备状态，非编辑表单 E2E）', async ({
  page,
}) => {
  await page.goto('/activities/activity-club');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    '摄影社漫游校园',
  );
  await page.evaluate(async () => {
    const path = '/src/services/mockApi.ts';
    const api: typeof import('../../src/services/mockApi') = await import(path);
    const result = await api.updateActivity(
      'activity-club',
      { capacity: 3 },
      { id: 'liu-yifan', name: '柳一帆' },
      Date.now(),
    );
    if (!result.ok) throw new Error(result.error);
  });
  await page.reload();
  await expect(
    page.getByRole('progressbar', { name: '报名人数 3/3', exact: true }),
  ).toHaveAttribute('value', '3');
  await expect(
    page
      .getByRole('region', { name: '已报名名单', exact: true })
      .getByRole('listitem'),
  ).toHaveText(['徐楠', '林子涵', '陈悦']);
  await expect(
    page.getByRole('region', { name: '候补名单', exact: true }),
  ).toContainText('暂无候补人员');
  await capture(page, '08-capacity-roster');
});
