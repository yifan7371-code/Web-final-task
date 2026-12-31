import type { Page } from '@playwright/test';
import { test, expect } from '../e2e/browser';
import {
  activityForm,
  baseURL,
  button,
  field,
  finish,
  link,
  register,
  shot,
  unique,
} from './fixtures';

const search = (page: Page) => page.getByLabel('搜索活动', { exact: true });

// Edge 为稳定滚动条预留宽度时，scrollWidth - clientWidth 可能为负。
// 直接测量页面能向右滚动的距离，并还原原来的位置。
async function horizontalRange(page: Page) {
  return page.evaluate(() => {
    const root = document.scrollingElement ?? document.documentElement;
    const initial = root.scrollLeft;
    root.scrollTo({ left: root.scrollWidth, behavior: 'instant' });
    const range = root.scrollLeft;
    root.scrollTo({ left: initial, behavior: 'instant' });
    return range;
  });
}

test('横向溢出检查能分辨预留的滚动条和 1 像素的真实溢出', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.setContent(
    '<!doctype html><style>html{scrollbar-gutter:stable}body{margin:0}</style><main>检验宽度</main>',
  );
  expect(await horizontalRange(page)).toBe(0);
  await page.addStyleTag({ content: 'main { width: calc(100% + 1px) }' });
  expect(await horizontalRange(page)).toBe(1);
  expect(await page.evaluate(() => window.scrollX)).toBe(0);
});

async function expectFirstScreen(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.locator('.event-actions a').first().waitFor();
  const bounds = await page.evaluate(() => {
    const card = document.querySelector('.event-card')!;
    const bottom = (selector: string) =>
      card.querySelector(selector)!.getBoundingClientRect().bottom;
    const nav = document.querySelector('.campus-nav')!;
    const limit =
      getComputedStyle(nav).position === 'fixed'
        ? nav.getBoundingClientRect().top
        : innerHeight;
    return {
      width: innerWidth,
      limit,
      title: bottom('h2'),
      location: bottom('p:nth-of-type(2)'),
      action: bottom('.event-actions a'),
    };
  });
  expect(await horizontalRange(page)).toBe(0);
  expect(
    Math.max(bounds.title, bounds.location, bounds.action),
  ).toBeLessThanOrEqual(bounds.limit);
  console.log('首屏', JSON.stringify(bounds));
  await shot(page, 'member-' + width);
}

test('T01 真实账号：四档首屏、冲突显示、键盘选场馆、返回与退出隔离', async ({
  page,
  browser,
}) => {
  const keyword = '秋季篮球 ' + unique();
  const first = keyword + ' 团队赛',
    second = keyword + ' 训练课';
  await register(page, '发起人');
  await activityForm(page, first, false, 50);
  const date = (await field(page, 'startTime').inputValue()).slice(0, 10);
  const url = await finish(page);
  await activityForm(page, second, false, 50);
  await finish(page);
  const ctx = await browser.newContext({ baseURL, locale: 'zh-CN' });
  const guest = await ctx.newPage();
  try {
    await register(guest, '报名同学', '/');
    for (const [width, height] of [
      [320, 720],
      [375, 812],
      [640, 812],
      [1360, 800],
    ])
      await expectFirstScreen(guest, width, height);
    await search(guest).fill(keyword);
    await expect(guest.getByRole('article')).toHaveCount(2);
    const card = guest.getByRole('article', { name: first, exact: true });
    await card.getByRole('button', { name: '报名', exact: true }).click();
    await expect(card).toContainText('本人已报名');
    await expect(guest.locator('main')).toContainText(
      '已隐藏 1 场时间冲突的活动',
    );
    await button(guest, '筛选').focus();
    await guest.keyboard.press('Enter');
    await guest.getByLabel('活动日期').fill(date);
    await guest.getByLabel('显示时间冲突', { exact: true }).check();
    await guest.getByLabel('名额状态').selectOption({ label: '有余位' });
    await expect(guest.getByRole('article')).toHaveCount(2);
    await expect(guest.getByRole('article', { name: second })).toContainText(
      '《' + first + '》',
    );
    await guest.getByLabel('名额状态').selectOption({ label: '我可报名' });
    await expect(guest.getByRole('article')).toHaveCount(0);
    await guest.getByLabel('名额状态').selectOption({ label: '有余位' });
    await button(guest, '筛选').click();
    await button(guest, '地图').click();
    const venue = guest
      .getByRole('group', { name: '地点列表' })
      .getByRole('button', { name: /东区篮球场/ });
    await venue.focus();
    await guest.keyboard.press('Space');
    await expect(guest.locator('.map-pin[aria-pressed="true"]')).toContainText(
      '东区篮球场',
    );
    await shot(guest, 'map-conflict');
    // 从 ?view=map 返回列表不能让旧地址重新打开地图，场馆与筛选应保留。
    await expect(guest).toHaveURL(baseURL + '/?view=map');
    await button(guest, '列表').click();
    await expect(guest).toHaveURL(baseURL + '/');
    await expect(button(guest, '地图')).toBeVisible();
    await expect(venue).toHaveCount(0);
    await guest.reload();
    await expect(button(guest, '地图')).toBeVisible();
    await expect(search(guest)).toHaveValue(keyword);
    await button(guest, '地图').click();
    await expect(venue).toHaveAttribute('aria-pressed', 'true');
    await link(guest, first).click();
    await expect(guest).toHaveURL(url);
    await link(guest, '返回活动大厅').click();
    await expect(search(guest)).toHaveValue(keyword);
    await expect(venue).toHaveAttribute('aria-pressed', 'true');
    await button(guest, '筛选').click();
    await expect(guest.getByLabel('活动日期')).toHaveValue(date);
    await expect(
      guest.getByLabel('显示时间冲突', { exact: true }),
    ).toBeChecked();
    await expect(guest.getByLabel('名额状态')).toHaveValue('有余位');
    await link(guest, '个人中心').click();
    await button(guest, '退出登录').click();
    await expect(search(guest)).toHaveValue('');
    await register(guest, '换号同学', '/');
    await expect(search(guest)).toHaveValue('');
    await search(guest).fill(keyword);
    await expect(guest.getByRole('article')).toHaveCount(2);
    await expect(
      card.getByRole('button', { name: '报名', exact: true }),
    ).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test('收藏接口样例：不占名额，筛选收藏，重载后取消', async ({ page }) => {
  const title = '收藏演练 ' + unique();
  await register(page, '收藏演练员');
  await activityForm(page, title);
  const url = await finish(page);
  const id = url.split('/').pop()!;
  const writes: string[] = [];
  let on = false;
  await page.route('**/api/me/bookmarks', (r) =>
    r.fulfill({ json: { ok: true, data: on ? [id] : [] } }),
  );
  await page.route('**/api/me/bookmarks/' + id, (r) => {
    const method = r.request().method();
    writes.push(method);
    on = method === 'PUT';
    return r.fulfill({
      json: { ok: true, data: { activityId: id, bookmarked: on } },
    });
  });
  await page.goto('/');
  await search(page).fill(title);
  await button(page, '收藏《' + title + '》').click();
  await expect(button(page, '取消收藏《' + title + '》')).toBeEnabled();
  await button(page, '收藏').click();
  await page.reload();
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(page.getByRole('article')).toContainText('余位 10');
  await page.goto(url);
  const remove = button(page, '取消收藏《' + title + '》');
  await expect(remove).toHaveAttribute('aria-pressed', 'true');
  await remove.click();
  await expect(button(page, '收藏《' + title + '》')).toBeEnabled();
  await expect(page.locator('article')).toContainText('余位 10');
  await page.goto('/?view=bookmarks');
  await expect(
    page.getByText('没有符合条件的收藏。', { exact: false }),
  ).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(0);
  expect(writes).toEqual(['PUT', 'DELETE']);
});

test('T03 封面大小、损坏输入、失败后重传，换图不重复创建或编辑', async ({
  page,
}) => {
  const title = '封面测试 ' + unique();
  await register(page, '图片测试员');
  await activityForm(page, title, false);
  const file = field(page, 'cover');
  await file.setInputFiles({
    name: 'too-large.png',
    mimeType: 'image/png',
    buffer: Buffer.alloc(8 * 1024 * 1024 + 1),
  });
  await expect(page.getByRole('alert')).toContainText('8 MiB');
  await expect(button(page, '确认发布')).toBeDisabled();
  await file.setInputFiles({
    name: 'broken.png',
    mimeType: 'image/png',
    buffer: Buffer.alloc(128),
  });
  await expect(page.getByRole('alert')).toBeVisible();
  await button(page, '使用默认封面').click();
  const url = await finish(page);
  const id = url.split('/').pop();
  await link(page, '管理本场活动').click();
  await link(page, '编辑活动').click();
  const { samplePicture } = await import('./fixtures');
  await file.setInputFiles(await samplePicture(page));
  await expect(page.getByText(/已压缩至/)).toBeVisible();
  const uploads: string[] = [];
  let patches = 0;
  page.on('request', (req) => {
    if (['PATCH', 'POST'].includes(req.method())) patches++;
  });
  await page.route('**/api/activities/' + id + '/cover', (r) => {
    if (r.request().method() !== 'PUT') return r.continue();
    uploads.push(r.request().headers()['x-upload-id']);
    return uploads.length === 1 ? r.abort() : r.continue();
  });
  await button(page, '预览变更').click();
  await expect(page.getByRole('dialog')).toContainText('不发送改期通知');
  await button(page, '确认保存').click();
  await button(page, '核对封面').click();
  await button(page, '重试上传封面').click();
  await expect(page.getByText('封面已上传并核对')).toBeVisible();
  expect(uploads).toHaveLength(2);
  expect(uploads[0]).toBe(uploads[1]);
  expect(patches).toBe(0);
  await link(page, '查看活动详情').click();
  await expect(page.locator('article img')).toHaveAttribute(
    'src',
    /cover\?v=1$/,
  );
});

test('8 MiB 整、手机长标题和表单错误焦点，临界输入仍可压缩并发布', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const title =
    '荔园校园分享课 ' + unique() + ' · ' + '前端页面与响应式布局'.repeat(6);
  await register(page, '体验同学');
  await activityForm(page, title, true);
  await field(page, 'location').fill('   ');
  await button(page, '确认发布').click();
  await expect(field(page, 'location')).toBeFocused();
  await expect(page.getByRole('alert')).toContainText('集合地点');
  await field(page, 'location').fill('未收录地点 · 南区校道树下');
  const jpeg = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 80;
    canvas.height = 40;
    return canvas.toDataURL('image/jpeg').split(',')[1];
  });
  const bytes = Buffer.from(jpeg, 'base64');
  const blocks = [bytes.subarray(0, 2)];
  for (let left = 8 * 1024 * 1024 - bytes.length; left > 0;) {
    const n = Math.min(left, 60000);
    const data = Buffer.alloc(n);
    data.writeUInt16BE(0xfffe, 0);
    data.writeUInt16BE(n - 2, 2);
    blocks.push(data);
    left -= n;
  }
  const buffer = Buffer.concat([...blocks, bytes.subarray(2)]);
  expect(buffer.length).toBe(8 * 1024 * 1024);
  await field(page, 'cover').setInputFiles({
    name: 'edge.jpg',
    mimeType: 'image/jpeg',
    buffer,
  });
  await expect(page.getByText(/已压缩至/)).toBeVisible();
  const url = await finish(page);
  await expect(page.getByText('封面已上传并核对')).toBeVisible();
  const manage = '/organizer/' + url.split('/').pop();
  for (const part of [
    url,
    manage,
    manage + '/edit',
    manage + '/checkin',
    '/',
  ]) {
    await page.goto(part);
    if (part === '/') {
      await search(page).fill(title.slice(0, 15));
      await expect(page.getByRole('article')).toHaveCount(1);
    } else if (part.endsWith('/edit'))
      await expect(field(page, 'title')).toHaveValue(title);
    else await expect(page.getByRole('heading', { name: title })).toBeVisible();
    for (const width of [375, 640, 1360]) {
      await page.setViewportSize({ width, height: 812 });
      expect(await horizontalRange(page), part + ' @ ' + width).toBe(0);
    }
  }
  await button(page, '地图').click();
  await expect(page.getByRole('group', { name: '地点列表' })).toContainText(
    '未收录地点',
  );
});
