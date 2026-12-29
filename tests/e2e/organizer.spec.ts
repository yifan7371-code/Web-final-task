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
    const cancelled = page
      .locator('.schedule-card')
      .filter({ hasText: '摄影社漫游校园' });
    await expect(cancelled).toHaveCount(0);
    await page.getByLabel('显示已取消活动').check();
    await expect(cancelled).toContainText('已取消');
    await page.getByRole('link', { name: '发起管理' }).click();
  }
});

test('扩容前校验候补人数下限，实际保存后两人转正，缩容不能挤掉已报者', async ({
  page,
}) => {
  const card = page.getByRole('article').filter({ hasText: '摄影社漫游校园' });
  await card.getByRole('link', { name: '编辑活动' }).click();
  const save = page.getByRole('button', { name: '保存修改' });
  await page.getByLabel('候补人数上限').fill('1');
  await save.click();
  await expect(page.getByRole('alert')).toContainText('不能小于当前候补人数');
  await page.getByLabel('候补人数上限').fill('3');
  await page.getByLabel('报名人数上限').fill('3');
  await save.click();
  await expect(card).toContainText('报名 3/3');
  await expect(card).toContainText('候补 0/3');
  await card.locator('summary').click();
  await expect(
    card.getByRole('region', { name: '已报名名单' }).locator('li'),
  ).toHaveText(['徐楠', '林子涵', '陈悦']);
  await capture(page, 'expansion');
  await card.getByRole('link', { name: '编辑活动' }).click();
  await page.getByLabel('报名人数上限').fill('2');
  await save.click();
  await expect(page.getByRole('alert')).toContainText('不能小于当前已报名人数');
  await capture(page, 'capacity-error');
  await page.getByLabel('演示用户').selectOption('chen-yue');
  await expect(page.getByRole('alert')).toContainText('只有活动发起者');
  await expect(save).toHaveCount(0);
  await page.getByRole('link', { name: /一周日程/ }).click();
  await expect(page.locator('.notifications-panel')).toContainText(
    '候补替补成功',
  );
  await expect(
    page.locator('.schedule-card').filter({ hasText: '摄影社漫游校园' }),
  ).toContainText('已报名');
});

test('375px 真正上传封面，拒绝伪图片和超限文件，恰好 200 KB 可保存和刷新', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole('main').getByRole('link', { name: '发布活动' }).click();
  const submit = page.getByRole('button', { name: '发布活动' });
  await submit.click();
  await expect(page.getByLabel('活动标题')).toBeFocused();
  await page.getByLabel('活动标题').fill('校园阅读交流会');
  await page.getByLabel('活动地点').fill('图书馆一楼');
  await page
    .getByLabel('活动描述')
    .fill('带上一本最近读过的书，分享一段喜欢的文字。');
  const preview = page.locator('.cover-panel .detail-cover');
  const image = await preview.screenshot();
  const limit = 200 * 1024;
  // 使用从真实图片截取的 PNG，补齐字节数以精确验证两侧的限制。
  const png = Buffer.concat([image, Buffer.alloc(limit - image.length)]);
  await page.getByRole('button', { name: '本地上传' }).click();
  const upload = page.getByLabel('本地图片', { exact: true });
  const file = { name: 'book.png', mimeType: 'image/png' };
  await upload.setInputFiles({ ...file, buffer: Buffer.from('不是图片') });
  await expect(page.getByRole('alert')).toContainText('损坏');
  await upload.setInputFiles({
    ...file,
    buffer: Buffer.concat([png, Buffer.alloc(1)]),
  });
  await expect(page.getByRole('alert')).toContainText('超过 200 KB');
  await submit.click();
  await expect(upload).toBeFocused();
  await capture(page, 'oversize-375');
  await upload.setInputFiles({ ...file, buffer: png });
  await expect(page.locator('.file-ready')).toBeVisible();
  await page.getByLabel('封面替代文本（选填）').fill('打开的书本与蓝色书签');
  await submit.click();
  await expect(
    page.getByRole('link', { name: '校园阅读交流会' }),
  ).toBeVisible();
  await page.reload();
  const saved = page.getByRole('img', { name: '打开的书本与蓝色书签' });
  await expect(saved).toHaveAttribute('src', /^data:image\/png;base64,/);
  await expect
    .poll(() => saved.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await capture(page, 'uploaded-375');
});

test('链接模式只收 HTTP(S)，图片加载失败时回退，编辑保留原链接和替代文本', async ({
  page,
}) => {
  await page.goto('/organizer/activity-club/edit');
  await page.getByRole('button', { name: '图片链接' }).click();
  const url = page.getByLabel('封面图片链接');
  const save = page.getByRole('button', { name: '保存修改' });
  await url.fill('file:///tmp/club.jpg');
  await save.click();
  await expect(page.getByRole('alert')).toContainText('有效图片链接');
  const address = 'https://img.example.invalid/missing.jpg';
  await page.route(address, (route) => route.abort());
  await url.fill(address);
  await expect(page.getByText('图片未能加载', { exact: false })).toBeVisible();
  await save.click();
  await expect(
    page.getByRole('img', { name: '《摄影社漫游校园》活动封面' }),
  ).toHaveAttribute('src', '/covers/default.svg');
  await page
    .getByRole('article')
    .filter({ hasText: '摄影社漫游校园' })
    .getByRole('link', { name: '编辑活动' })
    .click();
  await expect(url).toHaveValue(address);
  await expect(page.getByLabel('封面替代文本（选填）')).toHaveValue(
    '《摄影社漫游校园》活动封面',
  );
});

test('修改时间不能让已报名用户在同一时段参加两场活动', async ({ page }) => {
  // 徐楠已报名 08:15 的技术分享和 13:00 的摄影社，后者由柳一帆发起。
  await page
    .getByRole('article')
    .filter({ hasText: '摄影社漫游校园' })
    .getByRole('link', { name: '编辑活动' })
    .click();
  await page.getByLabel('开始时间').fill('2026-12-22T08:30');
  await page.getByLabel('结束时间').fill('2026-12-22T09:30');
  await page.getByRole('button', { name: '保存修改' }).click();
  await expect(page.getByRole('alert')).toContainText('已报名人员的日程冲突');
  await page.reload();
  await expect(page.getByLabel('开始时间')).toHaveValue('2026-12-22T13:00');
  await page.getByLabel('开始时间').fill('2026-12-22T09:00');
  await page.getByLabel('结束时间').fill('2026-12-22T10:00');
  await page.getByRole('button', { name: '保存修改' }).click();
  await expect(page.locator('main')).toContainText('已保存修改');
});
