import { expect } from '@playwright/test';
import { test } from '../nickname/fixtures.mjs';
import { local, check, sample } from '../../scripts/account-checks.mjs';
import { member } from '../../scripts/creation-checks.mjs';
import { submit, cancel } from '../../scripts/organizer-checks.mjs';
import {
  day,
  hour,
  calendar,
  inbox,
  setup,
  allNotices,
  join,
  leave,
  manual,
  login,
  change,
  get,
  link,
  button,
} from './member-fixture.mjs';

const target = (id) => calendar + '?activity=' + id;
const card = (p, title) =>
  p.getByRole('article', { name: title, exact: true }).first();
const badge = (p) => p.locator('.member-badge');
const dbState = (db, id) =>
  db.prepare('SELECT status FROM enrollments WHERE id=?').get(id).status;
const count = (db, uid) =>
  db
    .prepare(
      'SELECT count(*) n FROM enrollment_notifications WHERE user_id=? AND read_at IS NULL',
    )
    .get(uid).n;
const read = (db, uid) =>
  db
    .prepare(
      'SELECT read_at FROM enrollment_notifications WHERE user_id=? AND read_at IS NOT NULL ORDER BY read_at',
    )
    .all(uid);
const twoClicks = (el) =>
  el.evaluate((b) => {
    b.click();
    b.click();
  });
const markOne = (p) => p.getByRole('button', { name: /^标为已读/ }).first();
const markAll = (p) => button(p, '全部标为已读');
const notices = local + '/api/me/notices';
const schedule = local + '/api/me/schedule';
const openDay = async (page, id, title) => {
  await page.goto(target(id));
  await expect(card(page, title)).toBeFocused();
};
async function welcome(page, user, id) {
  await page.goto(target(id));
  await page.waitForURL(/login\?next=/);
  await page.locator('input[name=username]').fill(user.username);
  await page.locator('input[name=password]').fill(user.password);
  await button(page, '登录').click();
  await expect(page).toHaveURL(target(id));
}
test('R2-03/04/05/16 详情报名与候补直达，时区、登录回跳、刷新、切周、改期、取消及异常链接', async ({
  browser,
  db,
}) => {
  const ctx = await browser.newContext({
    timezoneId: 'America/Los_Angeles',
    viewport: { width: 375, height: 812 },
  });
  try {
    const p = await ctx.newPage(),
      g = await setup(ctx);
    const { event, start, host } = g;
    const id = await event('观鸟随笔', 1, 9);
    await p.clock.setFixedTime(new Date('2012-04-01T01:00Z'));
    await p.goto(local + '/activities/' + id);
    await button(p, '报名').click();
    await expect(p.getByRole('article')).toContainText('本人已报名');
    await link(p, '查看举办周日程').click();
    await expect(p).toHaveURL(target(id));
    const c = card(p, '观鸟随笔');
    await expect(c).toBeFocused();
    await p.reload();
    await expect(c).toBeFocused();
    let duplicate = 0;
    const track = (request) => {
      if (request.url() === notices) duplicate++;
    };
    p.on('request', track);
    await button(p, '上一周').click();
    await expect(p).toHaveURL(calendar + '?week=' + (start - 7 * day));
    await expect(p.getByText('这周还没有活动')).toBeVisible();
    p.off('request', track);
    expect(duplicate, '切周只重排日程，不重新拉取通知').toBe(0);
    await button(p, '本周').click();
    await expect(p).toHaveURL(calendar);
    await p.goBack();
    await p.goBack();
    await expect(c).toBeFocused();
    await p.goForward();
    await expect(p).toHaveURL(calendar + '?week=' + (start - 7 * day));
    await change(host, id, {
      startTime: start + 15 * day + 9 * hour,
      endTime: start + 15 * day + 10 * hour,
    });
    await openDay(p, id, '观鸟随笔');
    await button(p, '上一周').click();
    await expect(p).toHaveURL(calendar + '?week=' + (start + 7 * day));
    await submit(host, id, cancel(3, '临时闭馆'));
    await openDay(p, id, '观鸟随笔');
    await expect(c).toContainText('临时闭馆');
    await expect(c.getByRole('button')).toHaveCount(0);
    await p.getByLabel('已取消').uncheck();
    await button(p, '恢复筛选').click();
    await expect(c).toBeVisible();
    await entranceChecks(p, ctx, g, id);
    check(
      db
        .prepare(
          "SELECT count(*) n FROM enrollments WHERE activity_id=? AND status='cancelled_by_activity'",
        )
        .get(id).n === 1,
    );
  } finally {
    await ctx.close();
  }
});
async function entranceChecks(p, ctx, { user, event }, id) {
  await p.goto(calendar + '?activity=a&activity=b');
  await expect(p.getByText(/日程链接无效/)).toBeVisible();
  await p.goto(target('unknown'));
  await expect(p.getByText(/未找到你在这场/)).toBeVisible();
  const other = await member(local),
    wait = await event('手作课堂', 4, 13);
  await join(other, wait);
  await p.goto(local + '/activities/' + wait);
  await button(p, '加入候补').click();
  await expect(p.getByRole('article')).toContainText('本人候补第 1 位');
  await link(p, '查看举办周日程').click();
  await expect(card(p, '手作课堂')).toBeFocused();
  await p.getByLabel('候补中').uncheck();
  await expect(card(p, '手作课堂')).toHaveCount(0);
  await button(p, '本周').click();
  await expect(p).toHaveURL(calendar);
  await p.goBack();
  await expect(card(p, '手作课堂')).toBeFocused();
  await ctx.clearCookies();
  await welcome(p, user, id);
  await expect(card(p, '观鸟随笔')).toBeFocused();
  const response = await ctx.request.get(local + '/api/no-such-route');
  check(response.status() === 404 && (await response.json()).ok === false);
}
test('R2-05/06 旧报名不能误退重报，转正需再次确认，候补和正式键盘取消及同帧防重', async ({
  page,
  context,
  db,
}) => {
  const { event, me, host } = await setup(context),
    a = await member(local);
  const id = await event('手作体验', 0, 14);
  const old = await join(me, id);
  await openDay(page, id, '手作体验');
  await leave(me, id);
  const latest = await join(me, id, 3);
  await button(page, '退出报名').click();
  await expect(page.getByText(/报名状态或场次已变化/)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  check(dbState(db, old) === 'withdrawn' && dbState(db, latest) === 'enrolled');
  await manual(host, id, latest);
  await page.reload();
  await expect(card(page, '手作体验')).toContainText('已签到');
  await exitCheck(page, db, latest, '报名');
  const next = await event('午间读书会', 1, 13);
  await join(a, next);
  const eid = await join(me, next, 2, true);
  await openDay(page, next, '午间读书会');
  await leave(a, next);
  await button(page, '退出候补').click();
  await expect(button(page, '退出报名')).toBeEnabled();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  check(dbState(db, eid) === 'enrolled');
  const waiting = await event('音乐沙龙', 2, 14);
  await join(a, waiting);
  const last = await join(me, waiting, 2, true);
  await openDay(page, waiting, '音乐沙龙');
  await exitCheck(page, db, last, '候补');
});
async function exitCheck(page, db, eid, label) {
  const trigger = button(page, '退出' + label);
  const requests = [];
  const capture = (r) => {
    if (r.method() === 'DELETE') requests.push(r.url());
  };
  page.on('request', capture);
  await trigger.click();
  await expect(button(page, '保留' + label)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.click();
  await button(page, '保留' + label).click();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await twoClicks(button(page, '确认退出'));
  await expect(page.getByText(/^已退出《/)).toBeFocused();
  check(dbState(db, eid) === 'withdrawn' && requests.length === 1);
  page.off('request', capture);
}
test('R2-07 真实版本冲突、丢回包、断网、原号重试和回执恢复', async ({
  context,
  page,
  db,
}) => {
  const g = await setup(context);
  const id = await g.event('午间排练', 3, 10);
  const eid = await join(g.me, id);
  await openDay(page, id, '午间排练');
  await button(page, '退出报名').click();
  // 必须等资格校验完成再改地点，否则可能只验证了提交前的保护。
  await expect(button(page, '保留报名')).toBeFocused();
  await change(g.host, id, { location: '排练厅 B' });
  const response = page.waitForResponse(
    (r) => r.request().method() === 'DELETE',
  );
  await button(page, '确认退出').click();
  check((await response).status() === 409);
  await expect(card(page, '午间排练')).toContainText('排练厅 B');
  check(dbState(db, eid) === 'enrolled');
  await recover(page, db, id, eid);
});
async function recover(p, db, id, eid) {
  const path = local + '/api/activities/' + id + '/enrollments/';
  let writes = 0,
    queries = 0,
    written = false;
  const keys = new Set();
  await p.route(path + 'requests/*', (route) => {
    queries++;
    return queries < 3 ? route.abort() : route.continue();
  });
  await p.route(path + 'me', async (route) => {
    if (route.request().method() !== 'DELETE') return route.continue();
    writes++;
    keys.add(route.request().postDataJSON().requestId);
    if (writes === 2) {
      const actual = await route.fetch();
      written = actual.status() === 200 && dbState(db, eid) === 'withdrawn';
    }
    await route.abort();
  });
  await button(p, '退出报名').click();
  await button(p, '确认退出').click();
  await expect(button(p, '核对原操作')).toBeVisible();
  check(writes === 1 && queries === 1 && dbState(db, eid) === 'enrolled');
  await button(p, '按原编号重试').click();
  await expect.poll(() => queries).toBe(2);
  await expect(button(p, '核对原操作')).toBeVisible();
  check(written && writes === 2 && keys.size === 1);
  await button(p, '核对原操作').click();
  await expect(p.getByText(/^已退出《/)).toBeVisible();
  check(writes === 2 && queries === 3);
}

test('R2-05/08/09 四账号真实五类通知、清退、重复换场、已读持久化、跨会话与角标', async ({
  page,
  context,
  browser,
  db,
}) => {
  const g = await allNotices(context);
  const { me, uid, a, waiting, expire, skip, user } = g;
  const list = await get(me, 'me/notices');
  const items = (await get(me, 'me/schedule')).items;
  check(
    new Set(list.items.map((n) => n.kind)).size === 5 &&
      count(db, uid) === list.unreadCount,
  );
  check(
    items.find((i) => i.id === expire).status === 'waitlist_expired' &&
      items.find((i) => i.id === skip).position === 1,
  );
  await openDay(page, waiting, '木刻版画工坊');
  await expect(card(page, '木刻版画工坊')).toContainText('候补第 2 位');
  await page.getByLabel('候补中').uncheck();
  await expect(card(page, '木刻版画工坊')).toHaveCount(0);
  await expect(card(page, '草坪音乐会')).toContainText('场地积水');
  await expect(card(page, '晨光慢跑')).toContainText('已签到');
  await page.goto(target(expire));
  await expect(page.getByText(/候补已截止/)).toBeVisible();
  const before = await get(a, 'me/notices');
  await page.goto(inbox);
  const n = list.unreadCount;
  await expect(badge(page)).toHaveText(String(n));
  await expect(page.locator('.notice-item')).toHaveCount(n);
  await expect(page.getByText('校园观鸟笔记', { exact: true })).toHaveCount(2);
  for (const text of [
    '植物园北门',
    '荷花池畔',
    '生态园入口',
    '候补转正',
    '时间冲突',
    '候补截止',
    '活动取消',
  ])
    await expect(page.getByText(text, { exact: true }).first()).toBeVisible();
  const changes = page.locator('article').filter({ hasText: '校园观鸟笔记' });
  await changes.first().getByRole('button').click();
  await expect(
    changes.first().getByText('已读', { exact: true }),
  ).toBeVisible();
  await expect(changes.last().getByText('未读', { exact: true })).toBeVisible();
  await expect(badge(page)).toHaveText(String(n - 1));
  const first = read(db, uid)[0].read_at;
  check(count(db, uid) === n - 1);
  await page.reload();
  await expect(badge(page)).toHaveText(String(n - 1));
  const another = await browser.newContext();
  try {
    await login(another, user);
    const tab = await another.newPage();
    await tab.goto(inbox);
    await expect(badge(tab)).toHaveText(String(n - 1));
    await markAll(tab).click();
    await expect(markAll(tab)).toBeDisabled();
    await expect(tab.locator('.notice-item.read')).toHaveCount(n);
    check(count(db, uid) === 0 && read(db, uid)[0].read_at === first);
    await page.bringToFront();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(badge(page)).toHaveCount(0);
    check((await get(a, 'me/notices')).unreadCount === before.unreadCount);
  } finally {
    await another.close();
  }
});
async function changed(ctx) {
  const g = await setup(ctx);
  const id = await g.event('春日读书会', 3, 14);
  await join(g.me, id);
  await change(g.host, id, { location: '东区书吧' });
  await change(g.host, id, { location: '南区阅览室' });
  return { ...g, id };
}
async function hold(page, url, method) {
  const captured = Promise.withResolvers(),
    release = Promise.withResolvers();
  let delayed = false;
  await page.route(url, async (route) => {
    if (delayed || route.request().method() !== method) return route.continue();
    delayed = true;
    const reply = await route.fetch();
    captured.resolve(reply.status());
    await release.promise;
    await route.fulfill({ response: reply });
  });
  return { captured: captured.promise, release: () => release.resolve() };
}
async function observeAbort(p) {
  await watchOperations(p);
  await p.addInitScript(() => {
    const original = window.fetch;
    window.cancelled = [];
    window.fetch = (url, options) => {
      const input = String(url);
      if (input.startsWith('/api/me/'))
        options?.signal?.addEventListener('abort', () =>
          window.cancelled.push([input, options.method || 'GET']),
        );
      return original(url, options);
    };
  });
}
const aborted = (page, path, method = 'GET') =>
  page.evaluate(
    ([path, method]) =>
      window.cancelled.some(([p, m]) => p.startsWith(path) && m === method),
    [path, method],
  );
test('R2-09/10 延迟旧 GET、单条与全部互斥、写入期间新通知、同账号双标签、异常 PATCH 核对', async ({
  context,
  page,
  db,
}) => {
  const { host, uid, id } = await changed(context);
  await observeAbort(page);
  const tab = await context.newPage();
  await tab.goto(local + '/me');
  await expect(badge(tab)).toHaveText('2');
  await page.bringToFront();
  await page.goto(inbox);
  await expect(markOne(page)).toBeEnabled();
  const getDelay = await hold(page, notices, 'GET');
  await button(page, '刷新通知').click();
  check((await getDelay.captured) === 200);
  const oldRead = await pendingProbe(page, notices);
  const patchDelay = await hold(page, notices + '/*', 'PATCH');
  let writes = 0;
  page.on('request', (r) => {
    if (r.method() === 'PATCH') writes++;
  });
  await twoClicks(markOne(page));
  check((await patchDelay.captured) === 200 && count(db, uid) === 1);
  await expect(markAll(page)).toBeDisabled();
  expect(await oldRead()).toBe(true);
  await change(host, id, { location: '文科楼新馆' });
  getDelay.release();
  patchDelay.release();
  await expect(page.locator('.notice-item.unread')).toHaveCount(2);
  await expect(page.locator('.notice-item.read')).toHaveCount(1);
  await expect(badge(tab)).toHaveText('2');
  check(
    writes === 1 &&
      count(db, uid) === 2 &&
      (await aborted(page, '/api/me/notices')),
  );
  await page.route(notices, async (route) => {
    if (route.request().method() === 'PATCH') {
      const reply = await route.fetch();
      check(reply.status() === 200 && count(db, uid) === 0);
      return route.abort();
    }
    return route.continue();
  });
  await markAll(page).click();
  await expect(page.locator('.notice-item.read')).toHaveCount(3);
  await expect(badge(tab)).toHaveCount(0);
  check(writes === 2);
  await tab.close();
});
test('R2-11/12 同路径离页取消，切号后迟到的日程、通知和已读响应不恢复旧账号', async ({
  context,
  page,
}) => {
  await changed(context);
  await observeAbort(page);
  const delayed = await hold(page, schedule, 'GET');
  await page.goto(calendar);
  check((await delayed.captured) === 200);
  const away = await pendingProbe(page, schedule);
  await link(page, '站内通知').click();
  await expect(markOne(page)).toBeEnabled();
  expect(await away()).toBe(true);
  check(await aborted(page, '/api/me/schedule'));
  delayed.release();
  const held = await hold(page, notices + '/*', 'PATCH');
  await markOne(page).click();
  check((await held.captured) === 200);
  const write = await pendingProbe(page, notices + '/*', 'PATCH');
  await link(page, '一周日程').click();
  expect(await write()).toBe(true);
  check(await aborted(page, '/api/me/notices', 'PATCH'));
  held.release();
  const late = await hold(page, notices, 'GET');
  const pending = await hold(page, schedule, 'GET');
  await page.goto(inbox);
  check((await late.captured) === 200 && (await pending.captured) === 200);
  const noticeRead = await pendingProbe(page, notices);
  const titleRead = await pendingProbe(page, schedule);
  await switchAccount(context, page);
  expect(await noticeRead()).toBe(true);
  expect(await titleRead()).toBe(true);
  check(
    (await aborted(page, '/api/me/notices')) &&
      (await aborted(page, '/api/me/schedule')),
  );
  late.release();
  pending.release();
  await expect(page.getByText('暂时没有通知')).toBeVisible();
  await expect(badge(page)).toHaveCount(0);
  await expect(page.getByText('春日读书会')).toHaveCount(0);
  await page.goBack();
  await expect(page.getByText('春日读书会')).toHaveCount(0);
});
async function switchAccount(ctx, p) {
  const headers = { Origin: local };
  check(
    (
      await ctx.request.delete(local + '/api/session', { headers, data: {} })
    ).ok(),
  );
  check(
    (
      await ctx.request.post(local + '/api/users', { headers, data: sample() })
    ).ok(),
  );
  const done = p.waitForResponse((r) => r.url() === notices && r.ok());
  await p.evaluate(() => {
    const c = new BroadcastChannel('campus-account');
    c.postMessage('refresh');
    c.close();
  });
  await done;
}

async function retryFault(p, url, action) {
  await p.route(url, action, { times: 1 });
  await p.reload();
  await expect(p.getByRole('alert')).toBeVisible();
  await button(p, '重新加载').click();
}
const malformed = (route) =>
  route.fulfill({ contentType: 'text/plain', body: 'invalid' });
const unavailable = (route) =>
  route.fulfill({
    status: 503,
    json: { ok: false, code: 'SERVICE_UNAVAILABLE', error: '暂时不可用' },
  });
test('R2-02/11/13 日程和通知四态、非法数据、非 JSON、断网后恢复与 401 清理', async ({
  page,
  context,
}) => {
  const { me, event } = await setup(context);
  const delayed = await hold(page, schedule, 'GET');
  await page.goto(calendar);
  check((await delayed.captured) === 200);
  await expect(page.getByText('正在读取日程…')).toBeVisible();
  delayed.release();
  await expect(page.getByText('这周还没有活动')).toBeVisible();
  const title = '<i>开放日</i>';
  const id = await event(title, 2, 10);
  await join(me, id);
  await openDay(page, id, title);
  await expect(page.locator('article h3 i')).toHaveCount(0);
  for (const action of [
    unavailable,
    malformed,
    (r) => r.abort(),
    (r) =>
      r.fulfill({
        json: { ok: true, data: { today: 1, items: [], userId: 'spoof' } },
      }),
  ]) {
    await retryFault(page, schedule, action);
    await expect(card(page, title)).toBeVisible();
  }
  await page.unroute(schedule);
  await page.route(schedule, unavailable, { times: 1 });
  await page.goto(inbox);
  await expect(page.getByText('暂时没有通知')).toBeVisible();
  await button(page, '重试名称').click();
  await expect(button(page, '重试名称')).toHaveCount(0);
  for (const action of [
    malformed,
    unavailable,
    (r) =>
      r.fulfill({ json: { ok: true, data: { items: [], unreadCount: 3 } } }),
  ]) {
    await retryFault(page, notices, action);
    await expect(page.getByText('暂时没有通知')).toBeVisible();
  }
  await context.clearCookies();
  const request = page.waitForResponse(
    (r) => r.url() === notices && r.status() === 401,
  );
  await button(page, '刷新通知').click();
  await request;
  await expect(page).toHaveURL(/login\?next=/);
  await expect(badge(page)).toHaveCount(0);
});
test('R2-09/10/13 未写入的单条请求保留真实未读与焦点，可重试且不会减少相邻未读', async ({
  page,
  context,
  db,
}) => {
  const { uid } = await changed(context);
  await page.goto(inbox);
  await expect(badge(page)).toHaveText('2');
  const row = page.locator('.notice-item').first();
  await page.route(notices + '/*', unavailable, { times: 1 });
  await markOne(page).click();
  await expect(page.getByRole('alert')).toHaveText('部分通知仍未读，请重试。');
  await expect(row).toBeFocused();
  await expect(badge(page)).toHaveText('2');
  check(count(db, uid) === 2);
  await markOne(page).click();
  await expect(badge(page)).toHaveText('1');
  await expect(row).toBeFocused();
  await expect(page.locator('.notice-item.unread')).toHaveCount(1);
  check(count(db, uid) === 1);
});
test('R2-11/12/13 真实个人入口、发起摘要取消、迟到已读跨账号、登出及历史恢复', async ({
  page,
  context,
}) => {
  await changed(context);
  await observeAbort(page);
  await page.goto(local + '/me');
  const entries = page.locator('.member-links');
  for (const [name, path] of [
    ['我的一周日程', '/schedule'],
    ['站内通知', '/schedule?view=inbox'],
    ['我的收藏', '/?view=bookmarks'],
    ['我发起的活动', '/organizer'],
  ]) {
    const entry = entries.getByRole('link', { name });
    await expect(entry).toHaveAttribute('href', path);
    await entry.click();
    await expect(page).toHaveURL(local + path);
    await expect(badge(page)).toHaveText('2');
    await page.goBack();
  }
  await button(page, '发起管理').click();
  await expect(page.getByText('你还没有发起活动。')).toBeVisible();
  await entries.getByRole('link', { name: '站内通知' }).click();
  const pending = await hold(page, notices + '/*', 'PATCH');
  await markOne(page).click();
  check((await pending.captured) === 200);
  const patch = await pendingProbe(page, notices + '/*', 'PATCH');
  await switchAccount(context, page);
  expect(await patch()).toBe(true);
  await expect(page.getByText('暂时没有通知')).toBeVisible();
  check(await aborted(page, '/api/me/notices', 'PATCH'));
  pending.release();
  await expect(badge(page)).toHaveCount(0);
  await link(page, '个人中心').click();
  await button(page, '退出登录').click();
  await expect(page).toHaveURL(local + '/');
  await page.goBack();
  await expect(
    page.locator('.notice-item,.identity-name,.member-badge'),
  ).toHaveCount(0);
  check(
    await page.evaluate(() => !localStorage.length && !sessionStorage.length),
  );
});
async function fits(p) {
  const info = await p.evaluate(() => {
    const root = document.documentElement;
    const nav = document.querySelector('.campus-nav');
    const limit =
      getComputedStyle(nav).position === 'fixed'
        ? nav.getBoundingClientRect().top
        : innerHeight;
    const item = document.querySelector(
      '.week-event:last-of-type,.notice-list li:last-child,.settings',
    );
    return {
      width: innerWidth,
      overflow: root.scrollWidth - innerWidth,
      limit,
      hasContent: !!item,
    };
  });
  check(info.hasContent && info.overflow <= 0);
  const last = p.locator('.week-event,.notice-item,.settings').last();
  await last.evaluate((el) => el.scrollIntoView({ block: 'end' }));
  await p.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  const bottom = await last.evaluate((el) => el.getBoundingClientRect().bottom);
  console.log(
    'layout',
    info.width,
    info.overflow,
    Math.round(bottom),
    Math.round(info.limit),
  );
  check(bottom <= info.limit + 1);
}
test('R2-14/15 三档日程、通知及个人中心布局，跨日连续活动，键盘折叠和安全按钮', async ({
  page,
  context,
}) => {
  const g = await changed(context);
  const { start, event, me, id } = g;
  const text = '跨周开放工作坊与校园摄影长标题';
  const long = await event(text, 6, 22, '创意工作坊北区大楼三层东侧会议室', {
    endTime: start + 7 * day + 2 * hour,
  });
  await join(me, long);
  for (let i = 0; i < 3; i++)
    await join(me, await event('工作坊第' + (i + 1) + '场', 6, 10 + i * 2));
  for (const width of [375, 640, 1360]) {
    await page.setViewportSize({ width, height: 812 });
    await openDay(page, long, text);
    if (width === 1360)
      check(
        (await page
          .locator('.week-grid')
          .evaluate(
            (el) => getComputedStyle(el).gridTemplateColumns.split(' ').length,
          )) === 7,
      );
    else await collapse(page);
    await fits(page);
    await card(page, text).getByRole('button').click();
    await expect(button(page, '保留报名')).toBeFocused();
    await expect(button(page, '确认退出')).toBeInViewport();
    await page.keyboard.press('Escape');
    await button(page, '下一周').click();
    await expect(card(page, text)).toContainText('接上日');
    await page.goto(inbox);
    await expect(markOne(page)).toBeEnabled();
    await fits(page);
    await page.goto(local + '/me');
    await expect(button(page, '修改昵称')).toBeVisible();
    await fits(page);
    await expect(badge(page)).toHaveText('2');
  }
  await openDay(page, id, '春日读书会');
});
async function collapse(page) {
  const toggle = page.getByRole('button', { name: /周日/ });
  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

async function watchOperations(page) {
  await page.addInitScript(() => {
    const fetcher = window.fetch;
    window.operations = [];
    window.fetch = (url, init) => {
      const method = init?.method || 'GET';
      const item = {
        path: new URL(url, location.href).href,
        method,
        aborted: false,
        done: false,
      };
      window.operations.push(item);
      init?.signal?.addEventListener('abort', () => {
        item.aborted = true;
      });
      return fetcher(url, init).finally(() => {
        item.done = true;
      });
    };
  });
}
const sent = (p, method) =>
  p.evaluate(
    (m) => window.operations.filter((r) => r.method === m).length,
    method,
  );
// 在释放前锁定这一条请求的序号，已完成的旧请求不能满足本次取消检查。
async function pendingProbe(page, url, method = 'GET') {
  const ids = await page.evaluate(
    ([url, method]) =>
      window.operations.flatMap((r, i) => {
        const path = url.endsWith('/*')
          ? r.path.startsWith(url.slice(0, -1))
          : r.path === url;
        return path && r.method === method && !r.done && !r.aborted ? [i] : [];
      }),
    [url, method],
  );
  expect(ids).toHaveLength(1);
  return () => page.evaluate((i) => window.operations[i]?.aborted, ids[0]);
}
for (const all of [false, true]) {
  test(
    '复审通知 冷启动及同账号跳转期间' +
      (all ? '全部' : '单条') +
      '已读只提交一次，真实查库和回读',
    async ({ page, context, db }) => {
      const { uid } = await changed(context);
      await watchOperations(page);
      const cold = await hold(page, notices, 'GET');
      await page.goto(inbox);
      expect(await cold.captured).toBe(200);
      await expect(page.getByText('正在读取通知…')).toBeVisible();
      await expect(markOne(page)).toHaveCount(0);
      await expect(markAll(page)).toHaveCount(0);
      cold.release();
      await expect(badge(page)).toHaveText('2');
      const fresh = page.waitForResponse((r) => r.url() === notices && r.ok());
      await link(page, '一周日程').click();
      await fresh;
      await expect(page.getByText('这周还没有活动')).toBeVisible();
      const delayed = await hold(page, notices, 'GET');
      await link(page, '站内通知').click();
      expect(await delayed.captured).toBe(200);
      const action = all ? markAll(page) : markOne(page);
      try {
        await expect(action).toBeEnabled();
        const probe = await pendingProbe(page, notices);
        await twoClicks(action);
        const writes = await sent(page, 'PATCH');
        console.log(
          'first GET held, all, enabled click PATCH count',
          all,
          writes,
        );
        expect(writes).toBe(1);
        expect(await probe()).toBe(true);
        await expect(page.locator('.notice-item.read')).toHaveCount(
          all ? 2 : 1,
        );
        await expect(button(page, '刷新通知')).toBeEnabled();
      } finally {
        delayed.release();
      }
      expect(count(db, uid)).toBe(all ? 0 : 1);
      if (all) await expect(badge(page)).toHaveCount(0);
      else await expect(badge(page)).toHaveText('1');
      expect(await sent(page, 'PATCH')).toBe(1);
    },
  );
}

async function verifyAway(page, url, move) {
  const delay = await hold(page, url, 'GET');
  await button(page, '退出报名').click();
  expect(await delay.captured).toBe(200);
  const probe = await pendingProbe(page, url);
  try {
    await move();
  } finally {
    delay.release();
  }
  await expect(page.getByText('正在核对报名…')).toHaveCount(0);
  const aborted = await probe();
  const dialogs = await page.getByRole('dialog').count();
  console.log(
    'qualification GET aborted, stale dialog count',
    aborted,
    dialogs,
  );
  expect([aborted, dialogs, await sent(page, 'DELETE')]).toEqual([true, 0, 0]);
}
test('复审退出 切周和历史前进后退使旧资格失效，返回可重新确认退出', async ({
  page,
  context,
  db,
}) => {
  const { id, start } = await changed(context);
  const url = local + '/api/activities/' + id;
  await watchOperations(page);
  await openDay(page, id, '春日读书会');
  const empty = async () => {
    await expect(page.getByText('这周还没有活动')).toBeVisible();
  };
  await verifyAway(page, url + '/enrollments/me', async () => {
    await button(page, '上一周').click();
    await empty();
  });
  await expect(button(page, '上一周')).toBeFocused();
  await page.goBack();
  await expect(card(page, '春日读书会')).toBeFocused();
  await verifyAway(page, url, async () => {
    await page.goForward();
    await empty();
  });
  await page.goBack();
  await expect(card(page, '春日读书会')).toBeFocused();
  await button(page, '下一周').click();
  await expect(page).toHaveURL(calendar + '?week=' + (start + 7 * day));
  await page.goBack();
  await expect(card(page, '春日读书会')).toBeFocused();
  await button(page, '本周').click();
  await button(page, '下一周').click();
  await expect(card(page, '春日读书会')).toBeVisible();
  await verifyAway(page, url + '/enrollments/me', async () => {
    await page.goBack();
    await empty();
  });
  await page.goForward();
  await expect(button(page, '退出报名')).toBeEnabled();
  const eid = db
    .prepare('SELECT id FROM enrollments WHERE activity_id=?')
    .get(id).id;
  await exitCheck(page, db, eid, '报名');
});
test('复审退出 确认前切通知、换号取消读取，不向新视图提交', async ({
  page,
  context,
}) => {
  const { id } = await changed(context);
  await watchOperations(page);
  await openDay(page, id, '春日读书会');
  const detail = local + '/api/activities/' + id;
  await verifyAway(page, detail, async () => {
    await link(page, '站内通知').click();
    await expect(page.locator('.notice-item')).toHaveCount(2);
  });
  await page.goBack();
  await expect(card(page, '春日读书会')).toBeFocused();
  await verifyAway(page, detail + '/enrollments/me', async () => {
    await switchAccount(context, page);
    await expect(page.getByText(/未找到你在这场/)).toBeVisible();
  });
  await expect(badge(page)).toHaveCount(0);
});

test('复审退出 DELETE 已落库但回执未知，切周、切入通知后仍可按原编号核对', async ({
  page,
  context,
  db,
}) => {
  const { id } = await changed(context);
  const path = local + '/api/activities/' + id + '/enrollments/';
  const writes = Promise.withResolvers();
  const release = Promise.withResolvers();
  let deletes = 0;
  const keys = [];
  await page.route(path + 'me', async (r) => {
    if (r.request().method() !== 'DELETE') return r.continue();
    deletes++;
    keys.push(r.request().postDataJSON().requestId);
    const actual = await r.fetch();
    writes.resolve(actual.status());
    await release.promise;
    await r.abort();
  });
  await page.route(path + 'requests/*', (r) => {
    keys.push(r.request().url().split('/').at(-1));
    return keys.length === 2 ? r.abort() : r.continue();
  });
  await openDay(page, id, '春日读书会');
  await button(page, '退出报名').click();
  await button(page, '确认退出').click();
  try {
    expect(await writes.promise).toBe(200);
    expect(
      db.prepare('SELECT status FROM enrollments WHERE activity_id=?').get(id)
        .status,
    ).toBe('withdrawn');
    await button(page, '上一周').click();
    await expect(page.getByText('这周还没有活动')).toBeVisible();
  } finally {
    release.resolve();
  }
  await expect(button(page, '核对原操作')).toBeVisible();
  await link(page, '站内通知').click();
  await expect(page.locator('.notice-item')).toHaveCount(2);
  await page.goBack();
  await expect(button(page, '核对原操作')).toBeVisible();
  await button(page, '核对原操作').click();
  await expect(page.getByText(/^已退出《/)).toBeFocused();
  expect([deletes, keys.length, new Set(keys).size]).toEqual([1, 3, 1]);
});
