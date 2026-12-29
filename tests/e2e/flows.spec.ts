import { expect, test } from './browser';
import type { Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

const evidence = `${process.env.EVIDENCE_DIR || '.local/evidence/manual'}/screenshots`;

async function capture(page: Page, name: string) {
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: `${evidence}/${name}.png`, fullPage: true });
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-11T07:00:00.000Z'));
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: '活动列表', exact: true }),
  ).toBeVisible();
});

test('流程一 发布→大厅→详情报名→日程', async ({ page }) => {
  await page.getByRole('link', { name: '发起管理', exact: true }).click();
  await page
    .locator('main')
    .getByRole('link', { name: '发布活动', exact: true })
    .click();
  await page.getByLabel('活动标题', { exact: true }).fill('前端无障碍工作坊');
  await page.getByLabel('活动分类', { exact: true }).selectOption('tech');
  await page.getByLabel('开始时间', { exact: true }).fill('2026-12-14T14:00');
  await page.getByLabel('结束时间', { exact: true }).fill('2026-12-14T15:00');
  await page.getByLabel('活动地点', { exact: true }).fill('创新工坊');
  await page
    .getByLabel('活动描述', { exact: true })
    .fill('通过真实表单发布的测试活动');
  await page.getByLabel('报名人数上限', { exact: true }).fill('8');
  await page.getByLabel('候补人数上限', { exact: true }).fill('2');
  await page.getByRole('button', { name: '技术分享', exact: true }).click();
  await page.getByRole('button', { name: '发布活动', exact: true }).click();
  await expect(page.locator('main')).toContainText('已发布，可在活动大厅查看');
  await page.getByLabel('演示用户').selectOption('chen-yue');
  await page.getByRole('link', { name: '活动大厅', exact: true }).click();
  await page.getByLabel('搜索活动').fill('无障碍工作坊');
  await page.getByLabel('活动分类').selectOption('tech');
  await expect(page.locator('.activity-card')).toHaveCount(1);
  await page
    .getByRole('link', { name: '前端无障碍工作坊', exact: true })
    .click();
  await expect(
    page.getByRole('img', { name: '前端无障碍工作坊' }),
  ).toHaveAttribute('src', '/covers/tech.svg');
  await page.getByRole('button', { name: '立即报名', exact: true }).click();
  await page
    .getByRole('link', { name: '查看我的一周日程', exact: true })
    .click();
  await page.getByRole('button', { name: '下一周', exact: true }).click();
  const entry = page
    .locator('.schedule-card')
    .filter({ hasText: '前端无障碍工作坊' });
  await expect(entry).toContainText('已报名');
  await expect(entry).toContainText('创新工坊');
  await capture(page, 'publish-to-schedule');
});

test('流程二 满员候补→退出 FIFO 递补→日程与站内通知', async ({ page }) => {
  await page.getByRole('link', { name: '摄影社漫游校园', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    '摄影社漫游校园',
  );
  await page.getByRole('button', { name: '排队候补', exact: true }).click();
  await expect(page.locator('.detail-personal-state')).toHaveText(
    '当前状态：候补第 3 位',
  );
  await capture(page, '01-detail-waitlist');
  await page.getByLabel('演示用户', { exact: true }).selectOption('xu-nan');
  await page.getByRole('button', { name: '退出报名', exact: true }).click();
  await page.getByRole('button', { name: '确认退出', exact: true }).click();
  await page.getByLabel('演示用户', { exact: true }).selectOption('lin-zihan');
  await expect(page.locator('.detail-personal-state')).toHaveText(
    '当前状态：已报名',
  );
  await expect(
    page.getByRole('region', { name: '候补名单', exact: true }),
  ).toContainText('陈悦');
  await page
    .getByRole('link', { name: '查看我的一周日程', exact: true })
    .click();
  await expect(
    page.locator('.schedule-card').filter({ hasText: '摄影社漫游校园' }),
  ).toBeVisible();
  await expect(page.locator('.notifications-panel')).toContainText(
    '候补替补成功',
  );
  await page.getByRole('button', { name: '全部已读', exact: true }).click();
  await expect(
    page.getByRole('button', { name: '全部已读', exact: true }),
  ).toBeDisabled();
  await capture(page, '02-fifo-schedule-notification');
});

test('流程二分支 快进触发 1h 清退→候补消失→收到通知', async ({ page }) => {
  await page.getByLabel('演示用户', { exact: true }).selectOption('chen-yue');
  await page
    .getByRole('link', { name: 'Web 可访问性分享', exact: true })
    .click();
  await expect(page.locator('.detail-personal-state')).toHaveText(
    '当前状态：候补第 1 位',
  );
  await page.getByRole('button', { name: '快进 20 分钟', exact: true }).click();
  await expect(
    page.getByRole('region', { name: '候补名单', exact: true }),
  ).toContainText('暂无候补人员');
  await expect(page.locator('.detail-booking')).toContainText('候补已关闭');
  await page
    .getByRole('link', { name: '查看我的一周日程', exact: true })
    .click();
  await expect(page.locator('.notifications-panel')).toContainText(
    '候补自动取消',
  );
  await expect(page.locator('.notifications-panel')).toContainText(
    'Web 可访问性分享',
  );
  await capture(page, '03-one-hour-expiry');
});

test('流程三 冲突隐藏→显式查看→详情拦阻→退出原活动→改报与日程', async ({
  page,
}) => {
  await expect(
    page.getByRole('link', { name: '篮球基础训练', exact: true }),
  ).toHaveCount(0);
  await page.getByLabel('显示时间冲突的活动', { exact: true }).check();
  await page.getByRole('link', { name: '篮球基础训练', exact: true }).click();
  await expect(page.locator('.conflict-note')).toContainText(
    '校园讲坛：阅读与写作',
  );
  await expect(
    page.getByRole('button', { name: '立即报名', exact: true }),
  ).toHaveCount(0);
  await capture(page, '04-conflict-detail');
  await page.getByRole('link', { name: '返回活动大厅', exact: true }).click();
  await page
    .getByRole('link', { name: '校园讲坛：阅读与写作', exact: true })
    .click();
  await page.getByRole('button', { name: '退出报名', exact: true }).click();
  await page.getByRole('button', { name: '确认退出', exact: true }).click();
  await page.getByRole('link', { name: '返回活动大厅', exact: true }).click();
  await page.getByRole('link', { name: '篮球基础训练', exact: true }).click();
  await page.getByRole('button', { name: '立即报名', exact: true }).click();
  await page
    .getByRole('link', { name: '查看我的一周日程', exact: true })
    .click();
  await expect(
    page.locator('.schedule-card').filter({ hasText: '篮球基础训练' }),
  ).toBeVisible();
  await expect(
    page.locator('.schedule-card').filter({ hasText: '校园讲坛：阅读与写作' }),
  ).toHaveCount(0);
});

test('流程四 发起者取消→通知→冲突释放', async ({ page }) => {
  await expect(page.locator('.filter-summary')).toContainText(
    '已自动隐藏 1 场',
  );
  await expect(page.getByRole('link', { name: '篮球基础训练' })).toHaveCount(0);
  await page.getByLabel('演示用户', { exact: true }).selectOption('xu-nan');
  await page.getByRole('link', { name: '发起管理', exact: true }).click();
  const card = page
    .getByRole('article')
    .filter({ hasText: '校园讲坛：阅读与写作' });
  await card.getByRole('button', { name: '取消活动', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('取消原因', { exact: true }).fill('下雨改期');
  await dialog.getByRole('button', { name: '确认取消', exact: true }).click();
  await page.getByLabel('演示用户', { exact: true }).selectOption('liu-yifan');
  await page.getByRole('link', { name: '活动大厅', exact: true }).click();
  await expect(
    page.getByRole('link', { name: '篮球基础训练', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: '校园讲坛：阅读与写作', exact: true }),
  ).toHaveCount(0);
  await page.goto('/activities/activity-lecture');
  await expect(page.getByRole('note')).toContainText('下雨改期');
  await page
    .getByRole('link', { name: '查看我的一周日程', exact: true })
    .click();
  await expect(page.locator('.notifications-panel')).toContainText('下雨改期');
  const history = page
    .locator('.schedule-card')
    .filter({ hasText: '校园讲坛' });
  await expect(history).toHaveCount(0);
  await page.getByLabel('显示已取消活动').check();
  await expect(history).toContainText('已取消');
  await capture(page, 'cancel-to-schedule');
});

test('375px 详情无横向溢出，图片与 FIFO 名单可读，子路由刷新保留数据', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole('link', { name: '摄影社漫游校园', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    '摄影社漫游校园',
  );
  await page.getByRole('button', { name: '排队候补', exact: true }).click();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    '摄影社漫游校园',
  );
  await expect(page.locator('.detail-personal-state')).toContainText(
    '候补第 3 位',
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await capture(page, '05-detail-mobile-375');
});

test('非法 ID 与不存在的活动返回友好 404', async ({ page }) => {
  for (const id of ['not-exist', 'bad.id', '%20']) {
    await page.goto(`/activities/${id}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      '404 页面未找到',
    );
    await expect(
      page.getByRole('link', { name: '返回活动大厅', exact: true }),
    ).toBeVisible();
  }
});
