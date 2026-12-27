import type { Browser, Page } from '@playwright/test';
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
// 临时 D1 提供账号、活动和报名。只在此文件内补入 0008 发码与到场响应。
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
    code: null as string | null,
    at: null as number | null,
    clock: info.start - 7200000,
    writes: [] as string[],
    lose: false,
    offline: false,
  };
  await page.route(path + '/checkin-code', async (r) => {
    expect(r.request().method()).toBe('POST');
    expect(r.request().postDataJSON()).toEqual({});
    state.writes.push('generate');
    state.code = state.code ? '781256' : '013507';
    return r.fulfill({
      json: {
        ok: true,
        data: {
          activityId: info.id,
          checkinCode: state.code,
          updatedAt: state.clock,
        },
      },
    });
  });
  await page.route(path + '/checkins', async (r) => {
    if (r.request().method() === 'GET') {
      if (state.offline) return r.abort();
      const items =
        state.at === null
          ? []
          : [
              {
                enrollmentId: info.entry,
                checkedInAt: state.at,
                method: 'manual',
              },
            ];
      const data = {
        activityId: info.id,
        today: state.clock,
        status: 'open',
        endTime: info.end,
        checkinCode: state.clock >= info.end ? null : state.code,
        updatedAt: state.code ? info.start - 7200000 : null,
        enrolled: 1,
        checkedIn: items.length,
        items,
      };
      return r.fulfill({ json: { ok: true, data } });
    }
    expect(r.request().method()).toBe('POST');
    expect(r.request().postDataJSON()).toEqual({
      method: 'manual',
      enrollmentId: info.entry,
    });
    state.writes.push('manual');
    state.at ??= state.clock;
    if (state.lose) {
      state.lose = false;
      return r.abort();
    }
    return r.fulfill({
      json: {
        ok: true,
        data: {
          enrollmentId: info.entry,
          checkedInAt: state.at,
          method: 'manual',
        },
      },
    });
  });
  await page.route(path + '/checkins/' + info.entry, async (r) => {
    expect(r.request().method()).toBe('DELETE');
    state.writes.push('delete');
    state.at = null;
    return r.fulfill({
      json: { ok: true, data: { enrollmentId: info.entry, checkedIn: false } },
    });
  });
  return state;
}
async function openDesk(page: Page) {
  await link(page, '管理本场活动').click();
  await link(page, '现场签到').click();
  await expect(page).toHaveURL(/\/checkin$/);
}
test('T08 发起人生成、刷新、手动点到与撤销，确认回包丢失不重复提交', async ({
  page,
  browser,
}) => {
  const info = await lecture(page, browser);
  const state = await stubBoard(page, info);
  await openDesk(page);
  await expect(page.getByText('已到场 0 / 1 人')).toBeVisible();
  await button(page, '生成签到码').click();
  await expect(page.locator('.code-display')).toHaveText('013507');
  await shot(page, 'code-open');
  await button(page, '刷新签到码').click();
  await page.keyboard.press('Escape');
  await expect(button(page, '刷新签到码')).toBeFocused();
  await button(page, '刷新签到码').click();
  await button(page, '确认刷新签到码').click();
  await expect(page.locator('.code-display')).toHaveText('781256');
  await page.getByRole('searchbox').fill(info.entry);
  await button(page, '手动点到').click();
  await expect(page.getByRole('dialog')).toContainText(info.entry);
  state.lose = true;
  await button(page, '确认手动点到').click();
  await expect(page.getByRole('alert')).toContainText('提交结果待确认');
  await expect(page.getByText('已到场 1 / 1 人')).toBeVisible();
  await expect(page.getByRole('progressbar')).toHaveAttribute('value', '1');
  await button(page, '撤销签到').click();
  await button(page, '确认撤销签到').click();
  await expect(page.getByText('已到场 0 / 1 人')).toBeVisible();
  expect(state.writes).toEqual(['generate', 'generate', 'manual', 'delete']);
});
test('T08 另一端到场自动更新。离线不显示过期码，结束时只读', async ({
  page,
  browser,
}) => {
  const info = await lecture(page, browser);
  const state = await stubBoard(page, info);
  state.code = '062714';
  await page.setViewportSize({ width: 375, height: 812 });
  await openDesk(page);
  await expect(page.locator('.code-display')).toHaveText('062714');
  state.at = state.clock;
  await expect(button(page, '撤销签到')).toBeVisible({ timeout: 9000 });
  await shot(page, 'code-arrival', true);
  state.offline = true;
  await button(page, '刷新名单').click();
  await expect(page.getByRole('alert')).toContainText('未能确认');
  await expect(page.locator('main')).not.toContainText('062714');
  state.offline = false;
  state.clock = info.end;
  await button(page, '重新加载').click();
  await expect(page.getByText(/活动已结束/)).toBeVisible();
  await expect(button(page, '撤销签到')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('062714');
  expect(state.writes).toHaveLength(0);
});
test('T08 无需签到的活动没有入口，手输地址也不请求发码、登记', async ({
  page,
}) => {
  await register(page, '约球发起人');
  await activityForm(page, '约球 ' + unique());
  const url = await finish(page);
  const calls: string[] = [];
  page.on('request', (r) => {
    if (/\/checkin(s|-code)/.test(r.url())) calls.push(r.url());
  });
  await link(page, '管理本场活动').click();
  await expect(link(page, '编辑活动')).toBeVisible();
  await expect(link(page, '现场签到')).toHaveCount(0);
  await page.goto(baseURL + '/organizer/' + url.split('/').pop() + '/checkin');
  await expect(
    page.getByRole('heading', { name: '本场无需签到' }),
  ).toBeVisible();
  expect(calls).toHaveLength(0);
});
test('本场已有有效签到时，预览仍可核对，提交不发改期写入', async ({
  page,
  browser,
}) => {
  const info = await lecture(page, browser);
  const state = await stubBoard(page, info);
  state.at = state.clock;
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
