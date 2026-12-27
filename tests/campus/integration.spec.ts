import type { Browser, Page } from '@playwright/test';
import { test, expect } from '../e2e/browser';
import {
  activityForm,
  baseURL,
  button,
  field,
  finish,
  link,
  register,
  unique,
} from './fixtures';
import { isRoster } from '../../src/types/organizer';

// 只在本机隔离 D1 发布测试数据。参与者填码用真实 HTTP，不用页面模拟代替缺交的详情入口。
const headers = { Origin: baseURL };
async function setup(host: Page, browser: Browser) {
  await register(host, '联调主办方');
  await activityForm(host, '本地测试 · 课程体验 ' + unique(), true, 27);
  await field(host, 'location').fill('线上体验');
  await field(host, 'description').fill(
    '仅供本地联调课程平台功能，无需线下到场。',
  );
  const url = await finish(host);
  const id = url.split('/').pop();
  const api = baseURL + '/api/activities/' + id;
  const guest = await browser.newPage({ baseURL });
  await register(guest, '联调参加者');
  await guest.goto(url);
  await button(guest, '报名').click();
  await expect(guest.locator('article')).toContainText('本人已报名');
  const roster = await host.request.get(api + '/roster');
  expect(roster.status()).toBe(200);
  const { data } = await roster.json();
  if (!isRoster(data)) throw Error('真实名单格式不符');
  expect(Object.keys(data).sort()).toEqual([
    'activityId',
    'cancelReason',
    'entries',
    'rev',
    'status',
  ]);
  expect(data.entries).toHaveLength(1);
  expect(data.entries[0].status).toBe('enrolled');
  expect(data.activityId).toBe(id);
  expect((await guest.request.get(api + '/checkins')).status()).toBe(403);
  return { host, guest, id, api, url, eid: data.entries[0].enrollmentId };
}
type Scene = Awaited<ReturnType<typeof setup>>;
async function openDesk(page: Page) {
  await link(page, '管理本场活动').click();
  await link(page, '现场签到').click();
  await expect(page.getByText('已到场 0 / 1 人')).toBeVisible();
}
async function submitButton(page: Page, name: string) {
  await button(page, name).click();
  await button(page, '确认' + name).click();
}
async function board(s: Scene) {
  const res = await s.host.request.get(s.api + '/checkins');
  expect(res.status()).toBe(200);
  const { data } = await res.json();
  expect(Object.keys(data)).toHaveLength(9);
  expect(data.activityId).toBe(s.id);
  return data;
}
const arrival = (s: Scene, code: string) =>
  s.guest.request.post(s.api + '/checkins', {
    headers,
    data: { method: 'code', code },
  });
const manual = (s: Scene) =>
  s.host.request.post(s.api + '/checkins', {
    headers,
    data: { method: 'manual', enrollmentId: s.eid },
  });
async function revoke(s: Scene) {
  const res = await s.host.request.delete(s.api + '/checkins/' + s.eid, {
    headers,
    data: {},
  });
  expect(res.status()).toBe(200);
  expect((await board(s)).checkedIn).toBe(0);
}
async function generate(s: Scene) {
  const { host } = s;
  await button(host, '生成签到码').click();
  const shown = host.locator('.code-display strong');
  await shown.waitFor();
  const before = await shown.innerText();
  expect(/^[0-9]{6}$/.test(before)).toBe(true);
  await submitButton(host, '刷新签到码');
  await expect
    .poll(async () => (await shown.textContent()) !== before)
    .toBe(true);
  const after = await shown.innerText();
  expect(
    /^[0-9]{6}$/.test(after) && after === (await board(s)).checkinCode,
  ).toBe(true);
  expect((await arrival(s, before)).status()).toBe(400);
  return after;
}
async function verifyReturn(s: Scene) {
  const { guest, url, id, host, eid } = s;
  await button(guest, '退出报名').click();
  await button(guest, '确认退出').click();
  await expect(button(guest, '报名')).toBeEnabled();
  await guest.goto(baseURL + '/tickets/' + id);
  await expect(guest.getByText('当前没有这场活动的有效报名。')).toBeVisible();
  await guest.goto(url);
  await button(guest, '报名').click();
  await link(guest, '查看活动票').click();
  await expect(guest.locator('.ticket-reference')).toBeVisible();
  const fresh = await guest.locator('.ticket-reference').innerText();
  expect(fresh).not.toBe(eid);
  await button(host, '刷新名单').click();
  await expect(host.locator('.roster-lines')).toContainText(fresh);
  await expect(host.locator('.roster-lines')).not.toContainText(eid);
  await expect(host.getByText('已到场 0 / 1 人')).toBeVisible();
  expect((await board(s)).items).toHaveLength(0);
}
test('R3 真 D1 现场发码前手动点到、撤销、刷新废旧、另一端填码与同场重报', async ({
  page,
  browser,
}) => {
  const s = await setup(page, browser);
  try {
    await openDesk(page);
    await submitButton(page, '手动点到');
    await expect(page.getByText('已到场 1 / 1 人')).toBeVisible();
    const first = await board(s);
    expect(first.checkinCode === null).toBe(true);
    expect(first.items[0]).toMatchObject({
      method: 'manual',
      enrollmentId: s.eid,
    });
    const deletes: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'DELETE') deletes.push(r.url());
    });
    const response = page.waitForResponse(
      (r) =>
        r.url() === s.api + '/checkins/' + s.eid &&
        r.request().method() === 'DELETE',
    );
    await submitButton(page, '撤销签到');
    const deleted = await response;
    console.log('真实页面撤销', deleted.status());
    expect(deleted.status()).toBe(200);
    expect(deleted.request().headers()['content-type']).toBe(
      'application/json',
    );
    expect(deleted.request().postDataJSON()).toEqual({});
    await expect(button(page, '手动点到')).toBeEnabled();
    expect((await board(s)).checkedIn).toBe(0);
    expect(deletes).toEqual([s.api + '/checkins/' + s.eid]);
    await revoke(s);
    await expect(page.getByText('已到场 0 / 1 人')).toBeVisible();
    const code = await generate(s);
    const mark = await arrival(s, code);
    expect(mark.status()).toBe(200);
    const { data } = await mark.json();
    expect(data).toMatchObject({ method: 'code', enrollmentId: s.eid });
    const start = Date.now();
    expect((await (await arrival(s, code)).json()).data).toEqual(data);
    await expect(page.getByText('已到场 1 / 1 人')).toBeVisible();
    console.log('真实填码后现场更新毫秒', Date.now() - start);
    expect((await board(s)).items).toEqual([data]);
    expect((await s.guest.locator('article').innerText()).includes(code)).toBe(
      false,
    );
    await verifyReturn(s);
  } finally {
    await s.guest.close();
  }
});
async function preview(page: Page) {
  await button(page, '预览变更').click();
  await button(page, '确认保存').click();
}
async function successful(page: Page, s: Scene) {
  const written = page.waitForResponse(
    (r) => r.url() === s.api && r.request().method() === 'PATCH',
  );
  await preview(page);
  expect((await written).status()).toBe(200);
  return (await (await page.request.get(s.api)).json()).data;
}
test('R3 真 D1 改期预检拦截，预检后另一端点到触发 409 保留草稿，仅改地点及撤销后改期可保存', async ({
  page,
  browser,
}) => {
  const s = await setup(page, browser);
  try {
    const edit = baseURL + '/organizer/' + s.id + '/edit';
    const patches: number[] = [];
    page.on('response', (r) => {
      if (r.url() === s.api && r.request().method() === 'PATCH')
        patches.push(r.status());
    });
    expect((await manual(s)).status()).toBe(200);
    await page.goto(edit);
    const input = field(page, 'startTime');
    await expect(input).not.toHaveValue('');
    const draft = new Date(
      Date.parse((await input.inputValue()) + ':00Z') + 60000,
    )
      .toISOString()
      .slice(0, 16);
    await input.fill(draft);
    await preview(page);
    await expect(page.getByRole('alert')).toContainText('已有有效签到');
    await expect(input).toHaveValue(draft);
    expect(patches).toEqual([]);
    await revoke(s);
    // 只在真实 PATCH 进入服务端前插入一次真实签到，不改请求或伪造回包。
    const race = async (r: import('@playwright/test').Route) => {
      if (r.request().method() === 'PATCH')
        expect((await manual(s)).status()).toBe(200);
      await r.continue();
    };
    await page.route(s.api, race);
    const conflict = page.waitForResponse(
      (r) => r.url() === s.api && r.status() === 409,
    );
    await preview(page);
    expect((await (await conflict).json()).code).toBe('ACTIVE_CHECKINS');
    await expect(page.getByRole('alert')).toContainText('已有正式报名者签到');
    await expect(input).toHaveValue(draft);
    await page.unroute(s.api, race);
    await page.goto(edit);
    await field(page, 'location').fill('线上课程体验室');
    expect((await successful(page, s)).location).toBe('线上课程体验室');
    await revoke(s);
    await page.goto(edit);
    await input.fill(draft);
    expect((await successful(page, s)).startTime).toBe(
      Date.parse(draft + ':00+08:00'),
    );
    expect(patches).toEqual([409, 200, 200]);
    console.log('真实改期 PATCH 状态', patches);
  } finally {
    await s.guest.close();
  }
});

test('R3 现场真实发码后丢回包只查结果，另一端先签到及离页精确取消慢读取', async ({
  page,
  browser,
}) => {
  const s = await setup(page, browser);
  try {
    await openDesk(page);
    let writes = 0,
      stored = false;
    await page.route(s.api + '/checkin-code', async (route) => {
      writes++;
      const saved = await route.fetch();
      stored =
        saved.status() === 200 &&
        (await saved.json()).data.checkinCode === (await board(s)).checkinCode;
      await route.abort();
    });
    await button(page, '生成签到码').click();
    await expect(page.getByRole('alert')).toContainText('提交结果待确认');
    await page.locator('.code-display strong').waitFor();
    expect(stored && writes === 1).toBe(true);
    const code = await page.locator('.code-display strong').innerText();
    expect((await board(s)).checkinCode === code).toBe(true);
    await button(page, '手动点到').click();
    await expect(page.getByRole('dialog')).toContainText(s.eid);
    const calls: string[] = [];
    page.on('request', (r) => {
      if (r.url() === s.api + '/checkins') calls.push(r.method());
    });
    expect((await arrival(s, code)).status()).toBe(200);
    await expect(page.getByText('已到场 1 / 1 人')).toBeVisible();
    await button(page, '确认手动点到').click();
    await expect(page.getByRole('alert')).toContainText('此人的到场记录已变化');
    expect(calls).not.toContain('POST');
    expect((await board(s)).items[0].method).toBe('code');
    await slowLeave(s);
    expect(writes).toBe(1);
  } finally {
    await s.guest.close();
  }
});
async function slowLeave(s: Scene) {
  const page = s.host;
  let send!: () => void;
  const gate = new Promise<void>((resolve) => {
    send = resolve;
  });
  let ready!: () => void;
  const held = new Promise<void>((resolve) => {
    ready = resolve;
  });
  await page.route(
    s.api + '/checkins',
    async (r) => {
      const response = await r.fetch();
      expect(response.status()).toBe(200);
      ready();
      await gate;
      await r.fulfill({ response }).catch(() => {});
    },
    { times: 1 },
  );
  const request = page.waitForRequest(s.api + '/checkins');
  try {
    await button(page, '刷新名单').click();
    const exact = await request;
    await held;
    const failed = page.waitForEvent('requestfailed', (r) => r === exact);
    await link(page, '个人中心').click();
    expect((await failed).failure()?.errorText).toContain('ABORTED');
    await expect(page.locator('.member-links')).toBeVisible();
  } finally {
    send();
  }
  await expect(page.locator('.code-display')).toHaveCount(0);
}
test('R3 收藏真实跨会话互通且不占名额，登录回到受保护的现场入口', async ({
  page,
  browser,
}) => {
  const title = '本地课程体验 ' + unique();
  const username = 'u' + unique();
  const password = unique() + unique() + 'Aa9';
  await page.goto(baseURL + '/register');
  for (const [key, value] of Object.entries({
    username,
    nickname: '联调收藏者',
    registerPassword: password,
    confirmPassword: password,
  }))
    await field(page, key).fill(value);
  await button(page, '创建账号').click();
  await expect(page).toHaveURL(baseURL + '/me');
  await activityForm(page, title, true);
  await field(page, 'location').fill('线上自主体验');
  await field(page, 'description').fill('仅限本地课程体验，无需线下参与。');
  const url = await finish(page);
  const id = url.split('/').pop();
  const info = async () =>
    (await (await page.request.get(baseURL + '/api/activities/' + id)).json())
      .data;
  const before = await info();
  const other = await browser.newPage({ baseURL });
  try {
    const desk = baseURL + '/organizer/' + id + '/checkin';
    await other.goto(desk);
    await field(other, 'username').fill(username);
    await field(other, 'password').fill(password);
    await button(other, '登录').click();
    await expect(other).toHaveURL(desk);
    await expect(other.getByText('已到场 0 / 0 人')).toBeVisible();
    await page.goto(baseURL + '/');
    await page.getByLabel('搜索活动', { exact: true }).fill(title);
    const add = '收藏《' + title + '》';
    const remove = '取消' + add;
    const save = page.waitForResponse(
      (r) =>
        r.request().method() === 'PUT' && r.url().endsWith('/bookmarks/' + id),
    );
    await button(page, add).click();
    expect((await save).status()).toBe(200);
    await expect(button(page, remove)).toBeEnabled();
    await other.goto(baseURL + '/?view=bookmarks');
    const undo = other.waitForResponse(
      (r) =>
        r.request().method() === 'DELETE' &&
        r.url().endsWith('/bookmarks/' + id),
    );
    await button(other, remove).click();
    expect((await undo).status()).toBe(200);
    await page.goto(baseURL + '/?view=bookmarks');
    await expect(page.getByText(/没有符合条件的收藏/)).toBeVisible();
    const after = await info();
    expect([
      after.enrolled,
      after.remaining,
      after.waitlisted,
      after.rev,
    ]).toEqual([
      before.enrolled,
      before.remaining,
      before.waitlisted,
      before.rev,
    ]);
  } finally {
    await other.close();
  }
});

// 在本地 Pages 边界比较请求来源和正文。该测试直接使用原始 fetch 或 APIRequestContext，
// 不经过公共请求适配器，避免用适配后的结果反推底层传输。
async function probeDelete(
  page: Page,
  url: string,
  kind: string,
  zeroURL = url,
) {
  const method = 'DELETE';
  const browser = await page.evaluate(async (url) => {
    const res = await fetch(url, { method: 'DELETE' });
    return [res.status, (await res.json()).code];
  }, url);
  const raw = await page.request.delete(url, { headers });
  const direct = [raw.status(), (await raw.json()).code];
  const empty = await page.request.delete(zeroURL, {
    headers: { ...headers, 'Content-Type': 'application/json' },
    data: Buffer.alloc(0),
  });
  const zero = [empty.status(), (await empty.json()).code];
  const valid = await page.request.delete(url, { headers, data: {} });
  console.log(
    kind,
    method,
    '浏览器省略正文',
    browser,
    'HTTP 省略正文',
    direct,
    'JSON 零字节',
    zero,
    'JSON {}',
    valid.status(),
  );
  expect(browser).toEqual([415, 'JSON_REQUIRED']);
  expect(direct).toEqual([415, 'JSON_REQUIRED']);
  expect(zero[0]).toBe(200);
  expect(valid.status()).toBe(200);
}
test('R3 本机 Pages 边界：三种 DELETE 省略、显式空字节与合法空对象', async ({
  page,
  browser,
}) => {
  const s = await setup(page, browser);
  try {
    expect((await manual(s)).status()).toBe(200);
    const bookmark = baseURL + '/api/me/bookmarks/' + s.id;
    expect(
      (await page.request.put(bookmark, { headers, data: {} })).status(),
    ).toBe(200);
    const message = await page.request.post(s.api + '/comments', {
      headers,
      data: { content: '本地课程平台体验' },
    });
    expect(message.status()).toBe(201);
    const extra = await page.request.post(s.api + '/comments', {
      headers,
      data: { content: '零字节传输对照' },
    });
    expect(extra.status()).toBe(201);
    await probeDelete(page, s.api + '/checkins/' + s.eid, '撤销');
    expect((await board(s)).checkedIn).toBe(0);
    await probeDelete(page, bookmark, '取消收藏');
    expect(
      (await (await page.request.get(baseURL + '/api/me/bookmarks')).json())
        .data,
    ).toEqual([]);
    await probeDelete(
      page,
      s.api + '/comments/' + (await message.json()).data.id,
      '删除评论',
      s.api + '/comments/' + (await extra.json()).data.id,
    );
    expect(
      (await (await page.request.get(s.api + '/comments')).json()).data,
    ).toEqual([]);
  } finally {
    await s.guest.close();
  }
});

test('R3 撤销拒绝越权、错误媒体和非法字段，真实撤销后回包丢失只重读一次', async ({
  page,
  browser,
}) => {
  const s = await setup(page, browser);
  try {
    expect((await manual(s)).status()).toBe(200);
    const path = s.api + '/checkins/' + s.eid;
    const json = { headers, data: {} };
    expect((await s.guest.request.delete(path, json)).status()).toBe(403);
    expect((await page.request.delete(path + '-wrong', json)).status()).toBe(
      403,
    );
    expect(
      (await page.request.delete(path, { headers, data: '{}' })).status(),
    ).toBe(415);
    expect(
      (
        await page.request.delete(path, {
          headers,
          data: { operatorId: 'forged' },
        })
      ).status(),
    ).toBe(400);
    expect((await board(s)).checkedIn).toBe(1);
    await link(page, '管理本场活动').click();
    await link(page, '现场签到').click();
    await expect(page.getByText('已到场 1 / 1 人')).toBeVisible();
    let count = 0,
      reads = 0;
    page.on('request', (r) => {
      if (count && r.method() === 'GET' && r.url() === s.api + '/checkins')
        reads++;
    });
    await page.route(path, async (route) => {
      count++;
      expect(route.request().method()).toBe('DELETE');
      const result = await route.fetch();
      expect(result.status()).toBe(200);
      expect((await board(s)).checkedIn).toBe(0);
      await route.abort();
    });
    await submitButton(page, '撤销签到');
    await expect(page.getByRole('alert')).toContainText('提交结果待确认');
    await expect(button(page, '手动点到')).toBeEnabled();
    await expect(page.getByText('已到场 0 / 1 人')).toBeVisible();
    expect([count, reads]).toEqual([1, 1]);
    console.log('真实撤销后丢包 DELETE / 恢复 GET', count, reads);
  } finally {
    await s.guest.close();
  }
});
