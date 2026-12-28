import { chromium, type Page } from '@playwright/test';
import { test, expect } from '../e2e/browser';

const ball = '周六篮球约球';
const lecture = '校园讲座：读懂夜空';
const ballPath = '/activities/pickup-basketball';
const lecturePath = '/activities/campus-lecture';
const back = (page: Page) => page.getByRole('link', { name: '返回活动大厅' });
const evidence = '.local/evidence/a3-4-r1/';

async function inspect(page: Page, size: string) {
  await page.goto('/');
  await expect(
    page.getByRole('link', { name: '登录', exact: true }),
  ).toBeVisible();
  // 访客可以进入发起管理，登录后才能提交。公开列表不再摆放禁用的发布按钮。
  await expect(page.getByRole('link', { name: '发起管理' })).toHaveAttribute(
    'href',
    '/organizer',
  );
  await expect(page.getByRole('link', { name: '发布活动' })).toHaveCount(0);
  await expect(page.getByRole('article')).toHaveCount(2);
  if (size === 'desktop') {
    const layout = await page.locator('.event-grid').evaluate((grid) => {
      const [first, last] = Array.from(grid.children, (card) =>
        card.getBoundingClientRect(),
      );
      return {
        offset: Math.abs(last.top - first.top),
        gap: Math.abs(grid.getBoundingClientRect().right - last.right),
      };
    });
    expect(layout.offset).toBeLessThan(1);
    expect(layout.gap).toBeLessThan(1);
  }
  await expect(page.getByRole('article', { name: ball })).toContainText(
    '无需签到',
  );
  await expect(page.getByRole('article', { name: lecture })).toContainText(
    '现场 6 位签到码',
  );
  await expect(page.getByRole('article', { name: ball })).toContainText(
    '余位 8',
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: evidence + size + '-hall.png',
    fullPage: true,
  });
  // 手机分类按钮用简称，逐个核对完整无障碍名称。卡片和详情仍比较实际可见文本。
  const categories = page.getByRole('group', { name: '活动分类' });
  const labels = [
    '全部',
    '学术讲座',
    '社团文化',
    '体育运动',
    '志愿实践',
    '技术分享',
  ];
  const compact = ['全部', '讲座', '社团', '体育', '志愿', '技术'];
  for (const [idx, name] of labels.entries()) {
    const control = categories.getByRole('button', { name, exact: true });
    await expect(control).toBeVisible();
    expect(await control.innerText()).toBe(
      size === 'mobile' ? compact[idx] : name,
    );
    await expect(control).toHaveAttribute('aria-pressed', String(idx === 0));
  }
  const readings = [await page.locator('.hall-results').innerText()];
  for (const [title, path] of [
    [ball, ballPath],
    [lecture, lecturePath],
  ]) {
    const response = page.waitForResponse((res) =>
      res.url().endsWith('/api' + path),
    );
    await page.getByRole('link', { name: title, exact: true }).click();
    const detail = await response;
    expect(detail.status()).toBe(200);
    const id = path.split('/').pop()!;
    expect((await detail.json()).data).toMatchObject({ id, rev: 1 });
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect(page.getByRole('button', { name: '报名' })).toBeDisabled();
    await expect(page.locator('article')).not.toContainText(id);
    await expect(page.locator('article')).not.toContainText(
      /活动编号|版本\s*\d/,
    );
    readings.push(await page.locator('article').innerText());
    await page.screenshot({
      path: evidence + size + '/' + path.split('/').pop() + '.png',
      fullPage: true,
    });
    await back(page).click();
  }
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
  return readings;
}

test('两个独立会话分别读取大厅和两场详情，刷新后设置、版本和人数相同', async ({
  page,
  browser,
}) => {
  // 桌面环境沿用双进程。远程 Edge 通过两个独立的浏览上下文隔离会话。
  const separate =
    process.env.EDGE_CDP_URL || process.env.WSL_DISTRO_NAME
      ? null
      : await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
  const session = await (separate ?? browser).newContext({
    baseURL: 'http://127.0.0.1:8791',
    viewport: { width: 375, height: 812 },
    timezoneId: 'UTC',
    locale: 'zh-CN',
  });
  try {
    const phone = await session.newPage();
    const [desktop, mobile] = await Promise.all([
      inspect(page, 'desktop'),
      inspect(phone, 'mobile'),
    ]);
    expect(mobile).toEqual(desktop);
  } finally {
    await session.close();
    await separate?.close();
  }
});

test('直接访问不存在的活动可返回大厅，未知页面独立显示 404', async ({
  page,
}) => {
  await page.goto('/activities/not-here');
  await expect(page.getByRole('alert')).toContainText('未找到这场活动');
  await back(page).click();
  await expect(page.getByRole('article')).toHaveCount(2);
  await page.goto('/not-a-page');
  await expect(page.getByRole('heading')).toContainText('404');
});

test('切换详情后，故意延迟的第一场真实响应不能覆盖第二场', async ({ page }) => {
  // 在浏览器内延迟已收到的响应，模拟网络层无法取消请求。
  await page.addInitScript(() => {
    const fetchOriginal = window.fetch;
    window.fetch = async (...args) => {
      const result = await fetchOriginal(...args);
      if (result.url.endsWith('/api/activities/pickup-basketball')) {
        const copy = new Response(await result.text(), {
          headers: result.headers,
        });
        await new Promise((resolve) => {
          window.addEventListener('deliver-old-result', resolve, {
            once: true,
          });
          document.documentElement.dataset.held = 'yes';
        });
        document.documentElement.dataset.delivered = 'yes';
        return copy;
      }
      return result;
    };
  });
  await page.goto(ballPath);
  await expect(page.locator('html')).toHaveAttribute('data-held', 'yes');
  await back(page).click();
  await page.getByRole('link', { name: lecture, exact: true }).click();
  await expect(page.getByRole('heading', { name: lecture })).toBeVisible();
  await page.evaluate(() =>
    window.dispatchEvent(new Event('deliver-old-result')),
  );
  await expect(page.locator('html')).toHaveAttribute('data-delivered', 'yes');
  await expect(page.getByRole('heading', { name: lecture })).toBeVisible();
  await expect(page.locator('main')).not.toContainText(ball);
});

test('真实断网不回退演示数据，恢复后重试查询同一详情', async ({
  page,
  context,
}) => {
  await page.goto('/');
  const link = page.getByRole('link', { name: ball, exact: true });
  await expect(link).toBeVisible();
  await context.setOffline(true);
  await link.click();
  await expect(page.getByRole('alert')).toContainText('检查网络');
  await expect(page.getByLabel('演示用户')).toHaveCount(0);
  await expect(page.getByRole('article')).toHaveCount(0);
  await page.screenshot({ path: evidence + 'offline.png' });
  await context.setOffline(false);
  await page.getByRole('button', { name: '重新加载' }).click();
  await expect(page.getByRole('heading', { name: ball })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(ballPath + '$'));
});

test('空列表与错误格式显示不同提示，均不切回 Mock', async ({ page }) => {
  await page.route('**/api/activities', (route) =>
    route.fulfill({ json: { ok: true, data: [] } }),
  );
  await page.goto('/');
  await expect(page.getByRole('status')).toContainText('暂无公开活动');
  await page.route('**/api/activities', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<html></html>' }),
  );
  await page.getByRole('button', { name: '重新加载' }).click();
  await expect(page.getByRole('alert')).toContainText('格式异常');
  await expect(page.getByRole('article')).toHaveCount(0);
});
