// node demo/verify-notices.mjs [--live]。不接收自定义域名或端口。
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const live = args.length === 1 && args[0] === '--live';
if (args.length && !live) throw new Error('仅支持无参数或 --live。');
const origin = live
  ? 'https://campus-demo-yf7371.pages.dev'
  : 'http://127.0.0.1:8938';
const mode = live ? 'live' : 'local';
const root = fileURLToPath(new URL('../.local/', import.meta.url));
const out = join(root, 'notice-qa-1229');
const identities = ['liu', 'xu', 'li', 'host', 'xiaoman', 'ahe'];
const kinds = {
  activity_changed: ['morning', '活动变更', false],
  waitlist_promoted: ['morning', '候补转正', false],
  waitlist_skipped_conflict: ['reserve', '时间冲突', false],
  activity_cancelled: ['cancel', '活动取消', true],
  waitlist_expired_1h: ['deadline', '候补截止', true],
};
const inboxPath = '/schedule?view=inbox';
const notices = '/api/me/notices';
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  ignoreDefaultArgs: ['--hide-scrollbars'],
  args: live ? [] : ['--no-proxy-server'],
});
const ctx = await browser.newContext({
  serviceWorkers: 'block',
  locale: 'zh-CN',
  timezoneId: 'Asia/Shanghai',
});
const page = await ctx.newPage();
page.setDefaultTimeout(20000);
const problems = [];
const samples = new Map();
const $ = (name) => page.locator('#demo-' + name);
let stage = '检查演示环境';
let key = '';
let unlocked = false;
let restoreNeeded = false;

// 仅在测试端口允许写入已读状态。两种模式都不开放人数、时间或重置操作。
await ctx.route('**/*', (route) => {
  const req = route.request();
  const url = new URL(req.url());
  if (url.origin !== origin) return route.abort();
  if (['GET', 'HEAD'].includes(req.method())) return route.continue();
  if (req.method() === 'POST' && url.pathname === '/api/demo') {
    const { action, id } = req.postDataJSON();
    if (
      identities.includes(id) &&
      (action === 'switch' || (!live && action === 'restoreNotices'))
    )
      return route.continue();
  }
  if (
    !live &&
    req.method() === 'PATCH' &&
    /^\/api\/me\/notices(?:\/[0-9a-f]{64})?$/.test(url.pathname)
  )
    return route.continue();
  problems.push('已拦截非预期写入 ' + req.method() + ' ' + url.pathname);
  return route.abort();
});
page.on('pageerror', (err) => problems.push(err.name));
page.on('response', (res) => {
  const path = new URL(res.url()).pathname;
  if (path === '/api/session' && res.status() === 401) return;
  if (res.status() >= 400) problems.push(path + ' HTTP ' + res.status());
});

async function api(path, data) {
  const url = new URL(path, origin);
  assert.equal(url.origin, origin);
  if (data) {
    assert.equal(path, '/api/demo');
    assert.ok(
      ['unlock', 'switch', 'lock'].includes(data.action) ||
        (!live && data.action === 'restoreNotices' && data.id === 'liu'),
    );
  }
  const res = await ctx.request.fetch(url.href, {
    method: data ? 'POST' : 'GET',
    data,
    headers: { Origin: origin },
    maxRedirects: 0,
    timeout: 20000,
  });
  assert.equal(res.status(), 200, path + ' HTTP ' + res.status());
  const body = await res.json();
  if (data) assert.equal(body.ok, true, data.action);
  return body;
}
const get = async (path) => (await api(path)).data;
const demo = (action, fields = {}) => api('/api/demo', { action, ...fields });

async function verifyAccount(id, events) {
  stage = '核对身份 ' + id;
  await demo('switch', { id });
  const [user, inbox, agenda] = await Promise.all(
    ['/api/session', notices, '/api/me/schedule'].map(get),
  );
  assert.equal(user.id, id);
  const prefix = identities.indexOf(id) < 3 ? 'sample-a-' : 'sample-b-';
  const rows = inbox.items.filter((n) => n.activityId.startsWith('sample-'));
  const slots = agenda.items.filter((s) => s.id.startsWith('sample-'));
  assert.equal(inbox.items.filter((n) => !n.read).length, inbox.unreadCount);
  assert.equal(rows.length, 5);
  assert.equal(rows.filter((n) => !n.read).length, 3);
  assert.equal(slots.length, 5);
  const scenes = {};
  for (const [name, status] of Object.entries({
    morning: 'enrolled',
    reserve: 'waitlisted',
    workshop: 'enrolled',
    cancel: 'cancelled_by_activity',
    deadline: 'waitlist_expired',
  })) {
    const slot = slots.find((s) => s.id === prefix + name);
    const event = events.find((a) => a.id === prefix + name);
    assert.ok(slot && event, name);
    assert.equal(slot.enrollmentId, slot.id + '-' + id);
    assert.equal(slot.status, status);
    assert.equal(event.cancelled, name === 'cancel');
    for (const k of ['title', 'startTime', 'endTime'])
      assert.equal(slot[k], event[k], name + ' ' + k);
    assert.equal(slot.endTime - slot.startTime, 3600000);
    scenes[name] = slot;
  }
  const { morning, workshop, reserve, cancel, deadline } = scenes;
  assert.equal(morning.checkedInAt, morning.startTime + 120000);
  assert.ok(morning.checkedInAt <= agenda.today);
  assert.ok(reserve.position > 0 && reserve.startTime > agenda.today + 3600000);
  assert.ok(
    reserve.startTime < workshop.endTime &&
      workshop.startTime < reserve.endTime,
  );
  assert.ok(deadline.startTime - 3600000 <= agenda.today);
  for (const [kind, [scene, , read]] of Object.entries(kinds)) {
    const n = rows.find((r) => r.kind === kind);
    assert.equal(n?.activityId, scenes[scene].id, kind);
    assert.equal(n.read, read, kind);
    assert.ok(n.createdAt > 0 && n.createdAt <= agenda.today + 30000);
    assert.ok(read ? n.readAt >= n.createdAt : n.readAt === null);
    assert.ok(n.message.includes(scenes[scene].title), kind);
    if (kind === 'activity_changed') {
      assert.notEqual(n.before.location, n.after.location);
      for (const k of ['location', 'startTime', 'endTime'])
        assert.equal(n.after[k], morning[k]);
    }
    if (kind === 'activity_cancelled') {
      assert.ok(cancel.cancelReason);
      assert.equal(n.cancelReason, cancel.cancelReason);
    }
    if (kind === 'waitlist_expired_1h')
      assert.equal(n.createdAt, deadline.startTime - 3600000);
    if (kind === 'waitlist_skipped_conflict')
      assert.ok(n.message.includes(workshop.title));
  }
  samples.set(id, { scenes, inbox, rows });
  console.log(
    id,
    '五类样例、日程及 3 未读 2 已读通过，全部未读',
    inbox.unreadCount,
  );
}

async function snapshot(label) {
  await page.evaluate(() => document.fonts.ready);
  const overflow = await page.evaluate(() => {
    const result = [];
    if (document.documentElement.scrollWidth > innerWidth + 1)
      result.push('页面');
    const regions = document.querySelectorAll(
      '.demo-strip, #demo-sheet[open], #demo-body, .week-grid, .week-event, .week-status, .notice-item',
    );
    for (const el of regions) {
      if (el.clientWidth && el.scrollWidth > el.clientWidth + 1)
        result.push(el.id || el.className);
    }
    return result;
  });
  await page.screenshot({
    path: join(
      out,
      mode + '-' + page.viewportSize().width + '-' + label + '.png',
    ),
    fullPage: !label.startsWith('dialog'),
    animations: 'disabled',
  });
  assert.deepEqual(overflow, [], label + ' 横向溢出 ' + overflow.join(', '));
}

async function openDialog(current) {
  await $('notices').click();
  await $('sheet').getByRole('heading', { name: '通知演示' }).waitFor();
  assert.equal(await $('notice-identity').inputValue(), current || 'liu');
  assert.deepEqual(
    await $('notice-identity')
      .locator('option')
      .evaluateAll((opts) => opts.map((o) => o.value)),
    identities,
  );
  assert.ok(await $('reset').isHidden());
}
async function navigate(action, path, id) {
  await $('notice-identity').selectOption(id);
  await Promise.all([
    page.waitForEvent(
      'framenavigated',
      (frame) => frame === page.mainFrame() && frame.url() === origin + path,
    ),
    $('notice-' + action).click(),
  ]);
  await $('notices').waitFor();
  assert.equal(await $('identity').inputValue(), id);
}
async function checkCount(count) {
  const text = count ? '还有 ' + count + ' 条未读' : '全部已读';
  await page
    .locator('.notice-tools')
    .getByText(text, { exact: true })
    .waitFor();
  assert.equal(await page.locator('.notice-item.unread').count(), count);
  const badge = page.locator('#member-count');
  if (count)
    assert.equal(await badge.textContent(), count > 99 ? '99+' : String(count));
  else assert.equal(await badge.count(), 0);
}
const noticeCard = (row) =>
  page
    .locator('.notice-item')
    .filter({
      has: page.locator('a[href="/activities/' + row.activityId + '"]'),
    })
    .filter({ has: page.getByText(kinds[row.kind][1], { exact: true }) });

async function checkInbox(id) {
  const { inbox, rows, scenes } = samples.get(id);
  await checkCount(inbox.unreadCount);
  assert.equal(await page.locator('.notice-item').count(), inbox.items.length);
  for (const n of rows) {
    const card = noticeCard(n);
    const scene = scenes[kinds[n.kind][0]];
    await card
      .getByRole('heading', { name: scene.title, exact: true })
      .waitFor();
    await card.getByText(n.read ? '已读' : '未读', { exact: true }).waitFor();
    assert.equal(
      await card.locator('time').getAttribute('datetime'),
      new Date(n.createdAt).toISOString(),
    );
    await card
      .locator('a[href="/schedule?activity=' + n.activityId + '"]')
      .waitFor();
    if (n.kind === 'activity_changed') {
      for (const place of [n.before, n.after])
        await card
          .locator('.notice-diff')
          .getByText(place.location, { exact: true })
          .waitFor();
    }
    if (n.kind === 'activity_cancelled')
      assert.ok(
        (await card.locator('.notice-reason').innerText()).includes(
          n.cancelReason,
        ),
      );
  }
}

async function checkHall() {
  const hall = page.locator('.discovery');
  const button = (name) => hall.getByRole('button', { name, exact: true });
  await page.goto(origin + '/');
  await hall.locator('.hall-results[aria-busy="false"]').waitFor();
  const cancelled = hall.locator('a[href$="-cancel"]');
  assert.equal(await cancelled.count(), 0);
  await button('筛选').click();
  await button('全部活动').click();
  await hall.locator('.event-list article').first().waitFor();
  assert.equal(await cancelled.count(), 0);
  await button('地图').click();
  const search = hall.getByRole('searchbox');
  for (const id of ['liu', 'xiaoman']) {
    await search.fill(samples.get(id).scenes.cancel.title);
    await hall.getByText('共 0 场活动', { exact: true }).waitFor();
    assert.equal(await hall.locator('.event-card').count(), 0);
    const counts = await hall.locator('.venue-list small').allTextContents();
    assert.ok(counts.length && counts.every((s) => /^0 场/.test(s)));
  }
  await button('列表').click();
  await button('清空筛选').first().click();
  console.log('广场、全部活动、搜索和地图均已排除取消场次');
}

const colors = {
  enrolled: ['#e0f6e9', '#38835e', 'solid', '#085b3d', '#bcebcf'],
  waitlisted: ['#fff3d2', '#a86209', 'dashed', '#713b04', '#ffe1a0'],
  cancelled_by_activity: ['#f2f4f5', '#a8b4b9', 'solid', '#49575d', '#e1e6e8'],
};
async function checkWeek(id) {
  const { scenes } = samples.get(id);
  await page.locator('.week-grid, .week-empty').first().waitFor();
  const history = page.getByLabel('已取消', { exact: true });
  assert.equal(await history.isChecked(), false);
  assert.equal(
    await page.locator('.week-event.cancelled_by_activity').count(),
    0,
  );
  await snapshot('week');
  for (const [name, label] of [
    ['morning', '已签到'],
    ['reserve', '候补第 ' + scenes.reserve.position + ' 位'],
    ['workshop', '已报名'],
    ['cancel', '已取消'],
  ]) {
    const slot = scenes[name];
    const card = page.locator('.week-event.' + slot.status).filter({
      has: page.locator('a[href="/activities/' + slot.id + '"]'),
    });
    // 样例跨周时通过日程直达链接核对，保持演示时钟不变。
    if (!(await card.isVisible())) {
      await page.goto(origin + '/schedule?activity=' + slot.id);
      if (name === 'cancel') {
        await page
          .locator('.week-feedback')
          .filter({ hasText: slot.cancelReason })
          .waitFor();
        assert.equal(await card.count(), 0);
        assert.equal(await history.isChecked(), false);
        await history.check();
      }
      await card.waitFor();
      await snapshot('week-' + name);
    }
    assert.equal(
      (await card.locator('.week-status').innerText()).trim(),
      label,
    );
    assert.ok(
      (await card.locator('.week-venue').innerText()).includes(slot.location),
    );
    const actual = await card.evaluate((el) => {
      const hex = (s) =>
        '#' +
        s
          .match(/\d+/g)
          .map((n) => Number(n).toString(16).padStart(2, '0'))
          .join('');
      const box = getComputedStyle(el);
      const badge = getComputedStyle(el.querySelector('.week-status'));
      return [
        hex(box.backgroundColor),
        hex(box.borderTopColor),
        box.borderTopStyle,
        hex(badge.color),
        hex(badge.backgroundColor),
      ];
    });
    assert.deepEqual(actual, colors[slot.status], label);
    if (name === 'cancel') {
      await history.uncheck();
      assert.equal(await card.count(), 0);
    }
  }
}

async function checkWeekButtons() {
  const widths = [1360, 1698, 1153, 1152, 865, 768, 414, 375, 320];
  const boxes = new Map(widths.map((width) => [width, []]));
  const heading = page.locator('.week-tools h2');
  const nav = page.locator('.week-nav');
  const start = Date.parse('2026-12-28T00:00:00+08:00');
  await page.goto(origin + '/schedule?week=' + start);
  await heading.filter({ hasText: '2026年12月28日 — 2027年1月3日' }).waitFor();
  for (const name of [
    null,
    '下一周',
    '下一周',
    '上一周',
    '上一周',
    '上一周',
    '本周',
  ]) {
    if (name) {
      const previous = await heading.innerText();
      await nav.getByRole('button', { name, exact: true }).click();
      if (name !== '本周')
        await page.waitForFunction(
          (s) => document.querySelector('.week-tools h2')?.innerText !== s,
          previous,
        );
      else await page.waitForURL(origin + '/schedule');
    }
    for (const width of widths) {
      await page.setViewportSize({ width, height: 812 });
      const rects = await nav.evaluate((el) => {
        const { clientWidth, scrollWidth } = document.documentElement;
        const area = el.getBoundingClientRect();
        const overlap = [...el.parentElement.children].some((other) => {
          if (other === el) return false;
          const r = other.getBoundingClientRect();
          return (
            r.left < area.right &&
            r.right > area.left &&
            r.top < area.bottom &&
            r.bottom > area.top
          );
        });
        const coords = [...el.querySelectorAll('button')].flatMap((b) => {
          const { x, y, width, height } = b.getBoundingClientRect();
          return [x, y, width, height];
        });
        return { coords, overlap, overflow: scrollWidth > clientWidth };
      });
      assert.equal(rects.coords.length, 12);
      assert.ok(!rects.overlap && !rects.overflow, width + 'px 遮挡或溢出');
      boxes.get(width).push(rects.coords);
    }
  }
  const deltas = [];
  for (const [width, runs] of boxes) {
    const delta = Math.max(
      ...runs.flatMap((row) => row.map((x, i) => Math.abs(x - runs[0][i]))),
    );
    console.log(width, 'px 切周按钮最大位移', delta, 'px');
    deltas.push(delta);
  }
  assert.ok(Math.max(...deltas) < 0.1, '切换日期时周导航按钮移动');
}

async function localReads() {
  assert.ok(!live && origin === 'http://127.0.0.1:8938');
  stage = '本机验证已读及恢复';
  await openDialog('liu');
  await navigate('inbox', inboxPath, 'liu');
  await checkInbox('liu');
  const { rows, inbox } = samples.get('liu');
  assert.equal(inbox.items.length, 5);
  const item = rows.find((n) => n.kind === 'activity_changed');
  restoreNeeded = true;
  await noticeCard(item)
    .getByRole('button', { name: /标为已读/ })
    .click();
  await checkCount(2);
  await page.reload();
  await checkCount(2);
  const after = await get(notices);
  assert.equal(after.items.find((n) => n.id === item.id)?.read, true);
  const others = (box) => box.items.filter((n) => n.id !== item.id);
  assert.deepEqual(others(after), others(inbox));
  await page.getByRole('button', { name: '全部标为已读', exact: true }).click();
  await checkCount(0);
  await page.reload();
  await checkCount(0);
  assert.equal((await get(notices)).items.filter((n) => n.read).length, 5);
  await snapshot('all-read');
  await openDialog('liu');
  await navigate('restore', inboxPath, 'liu');
  await checkInbox('liu');
  assert.equal((await get(notices)).unreadCount, 3);
  restoreNeeded = false;
  await snapshot('restored');
}

try {
  await mkdir(out, { recursive: true });
  if (!live) {
    const h = await api('/__demo_health');
    assert.ok(h.ok && h.ready && h.site === 'liyuan-local-demo');
  }
  const initial = await api('/api/demo');
  assert.ok(initial.ready && !initial.unlocked);
  key = (
    await readFile(
      join(root, 'demo-release', live ? 'online.key' : 'local.key'),
      'utf8',
    )
  ).trim();
  assert.ok(key.length >= 24);
  await demo('unlock', { key });
  unlocked = true;
  const state = await api('/api/demo');
  assert.ok(state.unlocked && state.ready);
  assert.deepEqual(
    state.people.map((p) => p.id),
    identities,
  );
  for (const id of identities) await verifyAccount(id, state.activities);
  await demo('switch', { id: null });
  let viewer = null;
  for (const [width, height, id] of [
    [1360, 870, 'liu'],
    [375, 812, 'xiaoman'],
    [320, 720, 'liu'],
  ]) {
    stage = width + 'px 通知入口';
    await page.setViewportSize({ width, height });
    await page.goto(origin + '/');
    await page.locator('.campus-tools').waitFor();
    await openDialog(viewer);
    await snapshot('dialog');
    stage = width + 'px 通知和角标';
    await navigate('inbox', inboxPath, id);
    await checkInbox(id);
    await snapshot('inbox');
    stage = width + 'px 周表和状态颜色';
    await openDialog(id);
    await navigate('week', '/schedule', id);
    await checkWeek(id);
    viewer = id;
    console.log(stage, '通过');
  }
  stage = '已取消场次不进广场和地图';
  await checkHall();
  stage = '跨年切周按钮位置';
  await checkWeekButtons();
  if (!live) await localReads();
  assert.deepEqual(problems, []);
  console.log(mode, '通知和日程验证通过，截图目录', out);
} catch (err) {
  const text = String(err.message);
  console.error(
    '验证失败',
    stage,
    (key ? text.replaceAll(key, '***') : text).slice(0, 550),
  );
  process.exitCode = 1;
} finally {
  try {
    await page.close();
    if (!live && restoreNeeded) await demo('restoreNotices', { id: 'liu' });
  } finally {
    try {
      if (unlocked) await demo('lock');
    } finally {
      await browser.close();
    }
  }
}
