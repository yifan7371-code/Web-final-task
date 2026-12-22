import { mkdir } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, test } from './browser';

const directory =
  (process.env.EVIDENCE_DIR || '.local/evidence/manual') + '/screenshots';
async function capture(page: Page, name: string) {
  await mkdir(directory, { recursive: true });
  await page.screenshot({
    path: directory + '/' + name + '.png',
    fullPage: true,
  });
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-22T07:00:00+08:00'));
  await page.goto('/organizer');
  await expect(page.getByRole('heading', { name: '发起管理' })).toBeVisible();
});

test('管理台只显示本人发起的活动，名单按先后排列，键盘可放弃或确认取消', async ({
  page,
}) => {
  const article = page
    .getByRole('article')
    .filter({ hasText: '摄影社漫游校园' });
  await expect(page.getByRole('article')).toHaveCount(2);
  await expect(page.locator('main')).not.toContainText('图书馆志愿服务');
  await article.locator('summary').click();
  await expect(
    article.getByRole('region', { name: '候补名单' }).locator('li'),
  ).toHaveText(['林子涵', '陈悦']);
  await capture(page, 'roster');
  const trigger = article.getByRole('button', { name: '取消活动' });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  const reason = dialog.getByLabel('取消原因');
  const confirm = dialog.getByRole('button', { name: '确认取消' });
  await expect(reason).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(reason).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.click();
  await reason.fill('   ');
  await confirm.click();
  await expect(dialog.getByRole('alert')).toContainText('空格');
  await expect(reason).toBeFocused();
  await reason.fill('暴雨预警，校园步道暂停开放');
  await capture(page, 'confirm');
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect(
    article.getByRole('link', { name: '摄影社漫游校园' }),
  ).toBeFocused();
  await expect(article).toContainText('已取消');
  await expect(article.getByRole('link', { name: '编辑活动' })).toHaveCount(0);
  for (const user of ['lin-zihan', 'xu-nan', 'chen-yue']) {
    await page.getByLabel('演示用户').selectOption(user);
    await expect(article).toHaveCount(0);
    await page.getByRole('link', { name: /一周日程/ }).click();
    await expect(page.locator('.notifications-panel')).toContainText(
      '暴雨预警',
    );
    await expect(
      page.locator('.schedule-card').filter({ hasText: '摄影社漫游校园' }),
    ).toContainText('已取消');
    await page.getByRole('link', { name: '发起管理' }).click();
  }
});
