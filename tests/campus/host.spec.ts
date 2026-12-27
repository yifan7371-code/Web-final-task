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

test('带图发布丢回包后查回原编号，异账号报名、编辑通知、取消与越权', async ({
  page,
  browser,
}) => {
  const title = '周末三人篮球赛 ' + unique();
  const guest = await browser.newContext({
    baseURL,
    locale: 'zh-CN',
    viewport: { width: 375, height: 812 },
  });
  const visitor = await guest.newPage();
  try {
    await register(page, '发起同学', '/organizer/new');
    await activityForm(page, title);
    await field(page, 'cover').setInputFiles(await samplePicture(page));
    await expect(page.getByText('已压缩至', { exact: false })).toBeVisible();
    await shot(page, 'edit-desktop', true);
    let posts = 0,
      uploads = 0;
    await page.route('**/api/activities', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      posts++;
      const saved = await route.fetch();
      expect(saved.status()).toBe(201);
      return route.abort('failed');
    });
    await page.route('**/cover', async (route) => {
      if (route.request().method() !== 'PUT') return route.continue();
      uploads++;
      expect(route.request().postDataBuffer()!.length).toBeLessThanOrEqual(
        120 * 1024,
      );
      const saved = await route.fetch();
      expect(saved.ok()).toBe(true);
      return route.abort('failed');
    });
    const url = await finish(page);
    await button(page, '核对封面').click();
    await expect(page.getByText('封面已上传并核对')).toBeVisible();
    expect([posts, uploads]).toEqual([1, 1]);
    await button(page, '生成分享海报').click();
    await expect(page.locator('.share-poster')).toBeVisible();
    await shot(page, 'poster');
    await page.keyboard.press('Escape');
    await expect(button(page, '生成分享海报')).toBeFocused();
    await link(page, '管理本场活动').click();
    await expect(button(page, '刷新名单')).toBeVisible();
    const manager = page.url();
    await expect(link(page, '现场签到')).toHaveCount(0);
    await register(visitor, '参与同学');
    // 首次进入详情先等待本人会话。旧实现会先读访客视图，身份确认后又读一次。
    let detailReads = 0;
    const detailUrl = new URL(url).origin + '/api' + new URL(url).pathname;
    visitor.on('request', (req) => {
      if (req.url() === detailUrl && req.method() === 'GET') detailReads++;
    });
    let resume!: () => void;
    const gate = new Promise<void>((done) => {
      resume = done;
    });
    await visitor.route(
      '**/api/session',
      async (route) => {
        const reply = await route.fetch();
        await gate;
        await route.fulfill({ response: reply });
      },
      { times: 1 },
    );
    await visitor.goto(url);
    try {
      await expect(visitor.locator('main')).toContainText('正在核对登录状态');
      expect(detailReads).toBe(0);
    } finally {
      resume();
    }
    await expect(visitor.locator('article img')).toHaveAttribute(
      'src',
      /cover\?v=1$/,
    );
    expect(detailReads).toBe(1);
    await button(visitor, '报名').click();
    await expect(visitor.locator('article')).toContainText('本人已报名');
    await shot(visitor, 'detail-enrolled', true);
    await visitor.goto(manager);
    await expect(visitor.getByRole('alert')).toContainText('只有本场发起人');
    await expect(visitor.locator('.roster-lines')).toHaveCount(0);
    await button(page, '刷新名单').click();
    await expect(page.locator('.roster-lines')).toContainText('参与同学');
    await shot(page, 'roster');
    for (const place of ['东区篮球场 3 号场', '西区篮球场']) {
      await link(page, '编辑活动').click();
      await expect(page.locator('input[value="true"]')).toBeDisabled();
      await field(page, 'location').fill(place);
      await button(page, '预览变更').click();
      await expect(page.getByRole('dialog')).toContainText('预计通知 1 人');
      await expect(page.getByRole('dialog')).not.toContainText('签到记录');
      await button(page, '确认保存').click();
      await link(page, '管理本场活动').click();
      await expect(page.getByRole('main')).toContainText(place);
    }
    await link(page, '编辑活动').click();
    await button(page, '预览变更').click();
    await expect(page.getByRole('alert')).toContainText('内容尚未改变');
    await page.goto(manager);
    await button(page, '取消活动').click();
    const confirm = button(page, '确认取消活动');
    await expect(confirm).toBeDisabled();
    await page.getByLabel('取消原因').fill('场馆临时关闭');
    await confirm.click();
    await expect(page.locator('main')).toContainText('场馆临时关闭');
    await expect(page.locator('.roster-lines')).toContainText('随活动取消');
    await visitor.goto(url);
    await expect(visitor.locator('article')).toContainText('报名已停止');
    await expect(button(visitor, '报名')).toHaveCount(0);
    console.log(
      '核对活动',
      url.split('/').pop(),
      '创建和封面请求数',
      posts,
      uploads,
    );
  } finally {
    await guest.close();
  }
});

test('数字码活动设置锁定，编辑发生版本冲突时保留本人的改动和他人新地点', async ({
  page,
  context,
}) => {
  const title = '校园分享会 ' + unique();
  await page.setViewportSize({ width: 375, height: 812 });
  await register(page, '讲座发起人');
  await activityForm(page, title, true);
  await field(page, 'category').selectOption('lecture');
  await shot(page, 'edit-mobile', true);
  const url = await finish(page);
  await link(page, '管理本场活动').click();
  await expect(link(page, '现场签到')).toBeVisible();
  const management = page.url();
  await link(page, '编辑活动').click();
  await field(page, 'title').fill('修改后的' + title);
  const other = await context.newPage();
  await other.goto(management + '/edit');
  await field(other, 'location').fill('图书馆报告厅');
  await button(other, '预览变更').click();
  await button(other, '确认保存').click();
  await expect(link(other, '管理本场活动')).toBeVisible();
  await other.close();
  await button(page, '预览变更').click();
  await button(page, '确认保存').click();
  await button(page, '读取最新版本，保留我的修改').click();
  await expect(field(page, 'location')).toHaveValue('图书馆报告厅');
  await expect(field(page, 'title')).toHaveValue('修改后的' + title);
  await expect(page.locator('input[value="true"]')).toBeDisabled();
  await button(page, '预览变更').click();
  await shot(page, 'conflict');
  await button(page, '确认保存').click();
  await expect(link(page, '管理本场活动')).toBeVisible();
  await page.goto(url);
  await expect(page.locator('article')).toContainText('图书馆报告厅');
  await expect(page.locator('article')).toContainText('现场 6 位签到码');
  await expect(page.locator('article')).toContainText('修改后的' + title);
});
