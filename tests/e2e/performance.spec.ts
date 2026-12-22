import type { Page } from '@playwright/test';
import { expect, test } from './browser';
import { mkdir, writeFile } from 'node:fs/promises';
import type { RenderSample } from '../../src/dev/renderProfile';

async function exercisePage(page: Page, path: string) {
  if (path === '/') {
    await page
      .getByLabel('搜索活动', { exact: true })
      .pressSequentially('校园');
    await expect(page.locator('.activity-results')).toContainText(
      '校园地图采集工作坊',
    );
  }
  if (path.startsWith('/activities/')) {
    await page.getByRole('button', { name: '立即报名', exact: true }).click();
    await expect(page.locator('.detail-personal-state')).toContainText(
      '已报名',
    );
  }
  if (path === '/organizer') {
    await page.getByRole('button', { name: '取消活动' }).first().click();
    await page.getByLabel('取消原因').fill('模拟取消，保留活动');
    await page.getByRole('button', { name: '保留活动' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  if (path === '/organizer/new') {
    await page.getByLabel('活动标题').fill('体验交互');
    await page.getByRole('button', { name: '社团文化', exact: true }).click();
    await expect(page.locator('.cover-panel .detail-cover')).toHaveAttribute(
      'src',
      '/covers/club.svg',
    );
  }
  if (path.endsWith('/edit')) {
    await page.getByLabel('报名人数上限').fill('3');
    await page.getByRole('button', { name: '保存修改' }).click();
    await expect(page.locator('main')).toContainText('报名 3/3');
  }
}

test('开发态显式开启 React Profiler 后产生真实渲染样本', async ({ page }) => {
  const directory = `${process.env.EVIDENCE_DIR || '.local/evidence/manual'}/performance`;
  await mkdir(directory, { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('Tracing.start', {
    categories: 'devtools.timeline,blink.user_timing',
    transferMode: 'ReturnAsStream',
  });
  await page.goto('/?profile=1');
  await expect(
    page.getByRole('heading', { name: '活动列表', exact: true }),
  ).toBeVisible();
  const samples = await page.evaluate(() => window.__CAMPUS_PROFILE__ ?? []);
  expect(Array.isArray(samples)).toBe(true);
  expect(samples.length).toBeGreaterThan(0);
  const allSamples: RenderSample[] = [];
  const visits = [
    { path: '/', state: '已实现', title: '活动大厅' },
    {
      path: '/activities/activity-workshop',
      state: '已实现',
      title: '校园地图采集工作坊',
    },
    { path: '/schedule', state: '已实现', title: '一周日程' },
    { path: '/organizer', state: '已实现', title: '发起管理' },
    {
      path: '/organizer/new',
      state: '已实现',
      title: '发布活动',
    },
    {
      path: '/organizer/activity-club/edit',
      state: '已实现',
      title: '编辑活动',
    },
  ];
  const metrics = [];
  for (const visit of visits) {
    await page.goto(`${visit.path}?profile=1`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      visit.title,
    );
    await exercisePage(page, visit.path);
    const recorded = await page.evaluate(() => window.__CAMPUS_PROFILE__ ?? []);
    expect(recorded.length).toBeGreaterThan(0);
    allSamples.push(...recorded);
    metrics.push({ ...visit, cdp: await cdp.send('Performance.getMetrics') });
  }
  const complete = new Promise<string>((resolve, reject) =>
    cdp.once('Tracing.tracingComplete', (event) => {
      if (event.stream) resolve(event.stream);
      else reject(new Error('DevTools 没有返回轨迹数据流。'));
    }),
  );
  await cdp.send('Tracing.end');
  const handle = await complete;
  let trace = '';
  let done = false;
  while (!done) {
    const chunk = await cdp.send('IO.read', { handle });
    trace += chunk.base64Encoded
      ? Buffer.from(chunk.data, 'base64').toString('utf8')
      : chunk.data;
    done = chunk.eof;
  }
  await cdp.send('IO.close', { handle });
  await writeFile(`${directory}/devtools-trace.json`, trace);
  await writeFile(
    `${directory}/react-profiler.json`,
    JSON.stringify(
      {
        capturedAt: new Date().toISOString(),
        browser: await page.context().browser()?.version(),
        mode: 'React 18 development StrictMode; programmatic Profiler; DevTools Protocol timeline',
        visits,
        samples: allSamples,
        metrics,
      },
      null,
      2,
    ),
  );
  expect(
    allSamples.every(
      (s) => Number.isFinite(s.actualDuration) && s.actualDuration >= 0,
    ),
  ).toBe(true);
});
