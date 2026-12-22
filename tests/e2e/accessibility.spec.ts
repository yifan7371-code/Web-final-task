import { test, expect } from './browser';
import { STORE_STORAGE_KEY } from '../../src/services/storage';

const routes = [
  ['/', '活动大厅'],
  ['/activities/activity-club', '摄影社漫游校园'],
  ['/schedule', '一周日程'],
  ['/organizer', '发起管理'],
  ['/organizer/new', '发布活动'],
  ['/organizer/activity-club/edit', '编辑活动'],
  ['/not-found', '404 页面未找到'],
];

for (const width of [375, 640, 1360]) {
  test(width + 'px 全站主页面、标签与层级核查', async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    for (const [path, heading] of routes) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
      await expect(page.getByRole('main')).toBeVisible();
      await expect(
        page.getByRole('navigation', { name: '主导航' }),
      ).toBeVisible();
      if (path.startsWith('/activities/'))
        await expect(
          page.getByRole('navigation', { name: '详情页导航' }),
        ).toBeVisible();
      const audit = await page.evaluate(() => {
        const root = document.documentElement;
        const labels = Array.from(
          document.querySelectorAll<HTMLInputElement>('input,textarea,select'),
        );
        const levels = Array.from(
          document.querySelectorAll('h1,h2,h3,h4,h5,h6'),
          (h) => Number(h.tagName.slice(1)),
        );
        return {
          noOverflow: root.scrollWidth <= root.clientWidth,
          linked: labels.every(
            (control) =>
              control.id &&
              Array.from(control.labels ?? []).some(
                (l) => l.htmlFor === control.id,
              ),
          ),
          meaningfulAlt: Array.from(document.images).every(
            (img) => img.alt.trim().length > 0,
          ),
          hierarchy: levels.every((level, i) =>
            i === 0 ? level === 1 : level <= levels[i - 1] + 1,
          ),
        };
      });
      expect(audit, path).toEqual({
        noOverflow: true,
        linked: true,
        meaningfulAlt: true,
        hierarchy: true,
      });
    }
  });
}

test('键盘跳至正文且换页后焦点回到 main，发布按钮可见焦点边框', async ({
  page,
}) => {
  await page.goto('/organizer');
  const main = page.getByRole('main');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: '跳至主要内容' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(main).toBeFocused();
  await page.keyboard.press('Tab');
  const link = main.getByRole('link', { name: '发布活动' });
  await expect(link).toBeFocused();
  await expect(link).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Enter');
  await expect(main).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('活动标题')).toBeFocused();
});

test('坏缓存重建并明确提示，重置后消除提示且模拟时钟恢复', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.activity-card').first()).toBeVisible();
  await expect(page.locator('.storage-notice')).toHaveCount(0);
  await page.evaluate(
    (key) => localStorage.setItem(key, '{bad'),
    STORE_STORAGE_KEY,
  );
  await page.reload();
  await expect(page.locator('.storage-notice')).toContainText('已恢复演示数据');
  await expect(
    page.getByRole('link', { name: '摄影社漫游校园' }),
  ).toBeVisible();
  await page.getByRole('button', { name: '快进 20 分钟' }).click();
  await expect(page.locator('.clock-reading')).toContainText('模拟时间');
  await page.getByRole('button', { name: '重置演示数据' }).click();
  await expect(page.locator('.storage-notice')).toHaveCount(0);
  await expect(page.locator('.clock-reading')).toContainText('当前时间');
});
