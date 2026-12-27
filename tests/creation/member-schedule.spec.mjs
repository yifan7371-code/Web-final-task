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
    await button(p, '上一周').click();
    await expect(p).toHaveURL(calendar + '?week=' + (start - 7 * day));
    await expect(p.getByText('这周还没有活动')).toBeVisible();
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
  const patchDelay = await hold(page, notices + '/*', 'PATCH');
  let writes = 0;
  page.on('request', (r) => {
    if (r.method() === 'PATCH') writes++;
  });
  await twoClicks(markOne(page));
  check((await patchDelay.captured) === 200 && count(db, uid) === 1);
  await expect(markAll(page)).toBeDisabled();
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
  await link(page, '站内通知').click();
  await expect(markOne(page)).toBeEnabled();
  check(await aborted(page, '/api/me/schedule'));
  delayed.release();
  const held = await hold(page, notices + '/*', 'PATCH');
  await markOne(page).click();
  check((await held.captured) === 200);
  await link(page, '一周日程').click();
  check(await aborted(page, '/api/me/notices', 'PATCH'));
  held.release();
  const late = await hold(page, notices, 'GET');
  const pending = await hold(page, schedule, 'GET');
  await page.goto(inbox);
  check((await late.captured) === 200 && (await pending.captured) === 200);
  await switchAccount(context, page);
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
