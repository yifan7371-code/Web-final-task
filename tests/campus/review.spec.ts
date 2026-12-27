import { test, expect } from '../e2e/browser';
import type { Page, Browser } from '@playwright/test';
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
import type { Photo, Announcement } from '../../src/pages/hosting/reviewApi';

async function participants(browser: Browser, url: string, count: number) {
  for (let i = 0; i < count; i++) {
    const c = await browser.newContext({ baseURL });
    try {
      const page = await c.newPage();
      await register(page, '同学' + (i + 1));
      await page.goto(url);
      await button(page, '报名').click();
      await expect(page.locator('article')).toContainText('本人已报名');
    } finally {
      await c.close();
    }
  }
}

async function reviewPage(
  page: Page,
  browser: Browser,
  scan: boolean,
  count: number,
) {
  await register(page, '活动发起人');
  await activityForm(
    page,
    (scan ? '学院分享会 ' : '自由约球 ') + unique(),
    scan,
  );
  const url = await finish(page);
  const id = url.split('/').pop()!;
  await participants(browser, url, count);
  const source = await page.evaluate(async (id) => {
    const path = '/api/activities/' + id;
    const a = (await (await fetch(path)).json()).data;
    const entries = (await (await fetch(path + '/roster')).json()).data.entries;
    return {
      start: a.startTime,
      end: a.endTime,
      ids: entries.map(
        (r: { enrollmentId: string }) => r.enrollmentId,
      ) as string[],
    };
  }, id);
  const path = '**/api/activities/' + id;
  const summary = {
    activityId: id,
    serverTime: source.end,
    enrolled: count,
    feedbackCount: Math.min(count, 2),
    averageRating: count ? 4.5 : null,
    ...(scan
      ? {
          checkIns: source.ids
            .slice(0, 3)
            .map((enrollmentId, i) => ({
              checkInId: 'sim-' + i,
              enrollmentId,
              checkedInAt: source.start,
              method: 'manual',
            })),
        }
      : {}),
  };
  await page.route(path + '/summary', (r) =>
    r.fulfill({ json: { ok: true, data: summary } }),
  );
  let announcement: Announcement | null = null;
  let fail = true;
  await page.route(path + '/announcements', (r) => {
    if (fail) {
      fail = false;
      return r.abort();
    }
    if (r.request().method() === 'POST')
      announcement = {
        activityId: id,
        text: r.request().postDataJSON().text,
        updatedAt: source.end,
      };
    return r.fulfill({ json: { ok: true, data: announcement } });
  });
  const example = await samplePicture(page);
  const records: Photo[] = [];
  const writes: number[] = [];
  await page.route(path + '/photos', (r) =>
    r.fulfill({ json: { ok: true, data: records } }),
  );
  await page.route(path + '/photos/*', (r) => {
    const req = r.request();
    const url = new URL(req.url());
    const slot = Number(url.pathname.split('/').pop());
    const current = records.find((p) => p.slot === slot);
    if (req.method() === 'DELETE') {
      expect(req.headers()['x-photo-id']).toBe(current?.photoId);
      records.splice(
        records.findIndex((v) => v.slot === slot),
        1,
      );
      return r.fulfill({
        json: { ok: true, data: { photoId: current?.photoId, deleted: true } },
      });
    }
    if (req.method() === 'GET')
      return current && current.url === url.pathname + url.search
        ? r.fulfill({ contentType: 'image/png', body: example.buffer })
        : r.fulfill({ status: 404 });
    expect(req.method()).toBe('PUT');
    expect(req.headers()['content-type']).toBe('image/jpeg');
    expect(req.postDataBuffer()!.byteLength).toBeLessThanOrEqual(300 * 1024);
    writes.push(slot);
    if (slot === 2 && writes.filter((x) => x === 2).length === 1)
      return r.abort();
    expect(current).toBeUndefined();
    const photoId = 'pic-' + unique();
    const row = {
      slot,
      uploadId: req.headers()['x-upload-id'],
      photoId,
      url: url.pathname + '?v=' + photoId,
    };
    records.push(row);
    return r.fulfill({ json: { ok: true, data: row } });
  });
  await link(page, '管理本场活动').click();
  await link(page, '公告与复盘').click();
  await expect(page.locator('.metrics')).toBeVisible();
  return { records, writes, example };
}
test('T16、T17 前端：实际四人名单配合模拟到场、公告和照片，验证逐项重试和删除', async ({
  page,
  browser,
}) => {
  const { records, writes, example } = await reviewPage(page, browser, true, 4);
  const metrics = page.locator('.metrics');
  await expect(metrics).toContainText('正式报名4');
  await expect(metrics).toContainText('已到场3');
  await expect(metrics).toContainText('到场率75%');
  await expect(metrics).toContainText('未到场1');
  await expect(metrics).toContainText('平均评分4.5');
  await expect(page.locator('main')).toContainText('发起人与已签到者可见');
  await expect(page.getByRole('alert')).toContainText('无法读取公告');
  await button(page, '重新加载').click();
  await page.getByLabel('公告内容').fill('报告厅南门集合');
  await button(page, '发布公告').click();
  await expect(page.locator('.announcement-copy')).toHaveText('报告厅南门集合');
  await page.getByLabel('公告内容').fill('改在报告厅西门集合');
  await button(page, '更新公告').click();
  await expect(page.locator('.announcement-copy')).toHaveText(
    '改在报告厅西门集合',
  );
  await field(page, 'photos').setInputFiles(
    Array.from({ length: 7 }, () => example),
  );
  await expect(page.getByRole('alert')).toContainText('最多 6 张');
  await field(page, 'photos').setInputFiles([
    example,
    { ...example, name: 'another.png' },
  ]);
  await button(page, '上传照片 1').click();
  await expect(page.locator('main')).toContainText('照片 1 · 已保存');
  const first = records[0].photoId;
  await button(page, '上传照片 2').click();
  await expect(page.locator('.album-item [role=alert]')).toBeVisible();
  await button(page, '重试照片 2').click();
  await expect(page.locator('main')).toContainText('照片 2 · 已保存');
  expect(records[0].photoId).toBe(first);
  expect(writes).toEqual([1, 2, 2]);
  await expect
    .poll(() =>
      page
        .locator('.album-grid img')
        .evaluateAll((img) =>
          img.every((x) => (x as HTMLImageElement).naturalWidth > 0),
        ),
    )
    .toBe(true);
  await shot(page, 'report', true);
  await button(page, '删除照片 2').click();
  await expect(page.getByAltText('待删除的照片 2')).toBeVisible();
  await button(page, '确认删除').click();
  await expect(button(page, '删除照片 2')).toHaveCount(0);
  expect(records.map((p) => p.photoId)).toEqual([first]);
});
test('T18 前端：无需签到的场次完全隐藏出勤，公告失败时相册和统计可读', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await reviewPage(page, browser, false, 2);
  await expect(page.locator('.metrics')).not.toContainText(/到场|未签到/);
  await expect(page.locator('.metrics')).toContainText('平均评分4.5');
  await expect(page.locator('main')).toContainText('发起人与正式报名者可见');
  await expect(field(page, 'photos')).toBeEnabled();
  await shot(page, 'report-no-scan', true);
});
test('零人正式报名没有到场率，未到人数不含无效报名', async ({
  page,
  browser,
}) => {
  await reviewPage(page, browser, true, 0);
  await expect(page.locator('.metrics')).toContainText('到场率暂无数据');
  await expect(page.locator('.metrics')).toContainText('未到场0');
});
