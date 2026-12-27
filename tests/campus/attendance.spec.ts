import type { Browser, Page } from '@playwright/test';
import { BarcodeFormat, QRCodeWriter } from '@zxing/library';
import { test, expect } from '../e2e/browser';
import {
  activityForm,
  baseURL,
  button,
  finish,
  link,
  register,
  shot,
  unique,
} from './fixtures';
import type { Arrival } from '../../src/pages/hosting/attendance';

// 账号、发布和报名走本地 D1。仅未交接的 A4 与相机来源使用测试替身。
async function lecture(host: Page, browser: Browser) {
  await register(host, '主讲同学');
  await activityForm(host, '校园讲座 ' + unique(), true, 0.32);
  const url = await finish(host);
  const participant = await browser.newContext({ baseURL });
  try {
    const guest = await participant.newPage();
    await register(guest, '来听讲');
    await guest.goto(url);
    await button(guest, '报名').click();
    await expect(guest.locator('article')).toContainText('本人已报名');
  } finally {
    await participant.close();
  }
  const id = url.split('/').pop()!;
  const [activity, roster] = await host.evaluate(async (id) => {
    const path = '/api/activities/' + id;
    const data = async (path: string) =>
      (await (await fetch(path)).json()).data;
    return Promise.all([data(path), data(path + '/roster')]);
  }, id);
  return {
    id,
    start: activity.startTime,
    end: activity.endTime,
    entry: roster.entries[0].enrollmentId as string,
  };
}

async function stubBoard(
  page: Page,
  info: Awaited<ReturnType<typeof lecture>>,
) {
  const path = '**/api/activities/' + info.id;
  const state = {
    clock: info.start - 1800000,
    arrivals: [] as Arrival[],
    writes: 0,
    loseOnce: false,
  };
  await page.route(path + '/summary', (route) =>
    route.fulfill({
      json: {
        ok: true,
        data: {
          activityId: info.id,
          serverTime: state.clock,
          enrolled: 1,
          feedbackCount: 0,
          averageRating: null,
          checkIns: state.arrivals,
        },
      },
    }),
  );
  await page.route(path + '/checkins', async (route) => {
    state.writes++;
    const body = route.request().postDataJSON();
    if (body.method === 'scan' && body.token !== 'test-ticket-x')
      return route.fulfill({
        status: 409,
        json: {
          ok: false,
          code: 'WRONG_ACTIVITY',
          error: '请出示本场活动票。',
        },
      });
    if (body.method === 'manual') expect(body.enrollmentId).toBe(info.entry);
    const duplicate = !!state.arrivals.length;
    if (!duplicate)
      state.arrivals.push({
        enrollmentId: info.entry,
        checkInId: 'c1',
        checkedInAt: state.clock,
        method: body.method,
      });
    if (state.loseOnce) {
      state.loseOnce = false;
      return route.abort();
    }
    return route.fulfill({
      json: {
        ok: true,
        data: { ...state.arrivals[0], nickname: '来听讲', count: 1, duplicate },
      },
    });
  });
  await page.route(path + '/checkins/c1/revoke', (route) => {
    state.arrivals = [];
    return route.fulfill({
      json: { ok: true, data: { checkInId: 'c1', revoked: true, count: 0 } },
    });
  });
  return state;
}
function qrPoints(value: string) {
  const matrix = new QRCodeWriter().encode(
    value,
    BarcodeFormat.QR_CODE,
    256,
    256,
    new Map(),
  );
  const pixels = [];
  for (let y = 0; y < 256; y++)
    for (let x = 0; x < 256; x++)
      if (matrix.get(x, y)) pixels.push(256 * y + x);
  return pixels;
}
type CamWindow = Window & { track?: MediaStreamTrack };
async function camera(
  page: Page,
  kind: 'poster' | 'ticket' | 'wrong' | 'denied' | 'empty',
  poster?: string,
) {
  const points = qrPoints(kind === 'wrong' ? 'other-ticket' : 'test-ticket-x');
  await page.evaluate(
    ({ kind, poster, points }) => {
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
        configurable: true,
        value: async () => {
          if (kind === 'denied')
            throw new DOMException('拒绝授权', 'NotAllowedError');
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 512;
          const ctx = canvas.getContext('2d')!;
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, 512, 512);
          ctx.fillStyle = '#000';
          if (poster) {
            const img = new Image();
            img.src = poster;
            await img.decode();
            ctx.drawImage(img, 442, 691, 242, 242, 14, 14, 484, 484);
          } else if (kind !== 'empty')
            for (const p of points)
              ctx.fillRect((p % 256) * 2, Math.floor(p / 256) * 2, 2, 2);
          const stream = canvas.captureStream(5);
          (window as CamWindow).track = stream.getVideoTracks()[0];
          return stream;
        },
      });
    },
    { kind, poster, points },
  );
}
const track = (page: Page) =>
  page.evaluate(() => (window as CamWindow).track?.readyState);
test('T11、13、14、15 页面验证：实际解码、断网读回、重复登记、撤销和时段边界', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const info = await lecture(page, browser);
  const state = await stubBoard(page, info);
  await button(page, '生成分享海报').click();
  const poster = await page.locator('.share-poster').getAttribute('src');
  expect(poster).toMatch(/^data:image\/png/);
  await page.keyboard.press('Escape');
  state.clock -= 60000;
  await link(page, '管理本场活动').click();
  await link(page, '现场签到').click();
  await expect(page.getByText(/尚未开放签到/)).toBeVisible();
  await expect(button(page, '开始扫码')).toHaveCount(0);
  state.clock += 60000;
  await button(page, '刷新名单').click();
  await expect(button(page, '开始扫码')).toBeVisible();
  await camera(page, 'poster', poster!);
  await button(page, '开始扫码').click();
  await expect(page.getByRole('alert')).toContainText('这是活动链接');
  expect(state.writes).toBe(0);
  expect(await track(page)).toBe('ended');
  await camera(page, 'wrong');
  await button(page, '下一位').click();
  await button(page, '确认签到').click();
  await expect(page.getByRole('alert')).toContainText('本场活动票');
  await camera(page, 'ticket');
  await button(page, '下一位').click();
  await expect(page.getByRole('dialog')).toContainText('请当面核对');
  expect(await track(page)).toBe('ended');
  state.loseOnce = true;
  await button(page, '确认签到').click();
  await expect(page.getByText(/结果待确认/)).toBeVisible();
  await expect(page.locator('main')).toContainText('已到场 0 / 1 人');
  await shot(page, 'checkin-unknown');
  await button(page, '重新核对名单').click();
  await expect(page.locator('main')).toContainText('已到场 1 / 1 人');
  await button(page, '下一位').click();
  await button(page, '确认签到').click();
  await expect(page.locator('main')).toContainText('已登记，仍计一次');
  await expect(button(page, '下一位')).toBeEnabled();
  await shot(page, 'checkin-duplicate');
  await button(page, '撤销签到').click();
  await button(page, '确认撤销').click();
  await expect(page.locator('main')).toContainText('已到场 0 / 1 人');
  await camera(page, 'denied');
  await button(page, '下一位').click();
  await expect(page.getByRole('alert')).toContainText('权限被拒绝');
  await shot(page, 'checkin-manual');
  await button(page, '手动签到').click();
  await expect(page.getByRole('dialog')).toContainText(info.entry);
  await button(page, '确认签到').click();
  await expect(page.locator('main')).toContainText('已到场 1 / 1 人');
  state.clock = info.end;
  await button(page, '刷新名单').click();
  await expect(page.getByText(/活动已结束/)).toBeVisible();
  await expect(button(page, '撤销签到')).toHaveCount(0);
  await expect(button(page, '下一位')).toHaveCount(0);
});
test('离开页面关闭正在取景的相机；无需签到的活动手输地址也不请求相机或签到服务', async ({
  page,
  browser,
}) => {
  const info = await lecture(page, browser);
  await stubBoard(page, info);
  await link(page, '管理本场活动').click();
  await link(page, '现场签到').click();
  await camera(page, 'empty');
  await button(page, '开始扫码').click();
  await expect(page.getByText(/对准个人活动票/)).toBeVisible();
  expect(await track(page)).toBe('live');
  await link(page, '返回本场管理').click();
  await expect.poll(() => track(page)).toBe('ended');
  await activityForm(page, '自发约球 ' + unique());
  const url = await finish(page);
  let reads = 0;
  page.on('request', (req) => {
    if (req.url().match(/\/(summary|checkins)$/)) reads++;
  });
  await page.goto('/organizer/' + url.split('/').pop() + '/scan');
  await expect(page.locator('main')).toContainText('不可登记');
  await expect(button(page, '开始扫码')).toHaveCount(0);
  expect(reads).toBe(0);
});

test('本场已有有效签到时，预览仍可核对，提交不发改期写入', async ({
  page,
  browser,
}) => {
  const info = await lecture(page, browser);
  const state = await stubBoard(page, info);
  state.arrivals.push({
    enrollmentId: info.entry,
    checkInId: 'sign-a',
    checkedInAt: state.clock,
    method: 'manual',
  });
  let sent = 0;
  page.on('request', (req) => {
    if (req.method() === 'PATCH') sent++;
  });
  await link(page, '管理本场活动').click();
  await link(page, '编辑活动').click();
  const start = page.locator('[name=startTime]');
  await start.fill(
    new Date(info.start + 8 * 3600000 + 60000).toISOString().slice(0, 16),
  );
  await button(page, '预览变更').click();
  await expect(page.getByRole('dialog')).toContainText('改期前将核对签到记录');
  await button(page, '确认保存').click();
  await expect(page.getByRole('alert')).toContainText('已有有效签到');
  expect(sent).toBe(0);
});
