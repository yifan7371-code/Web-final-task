// 只配合 node demo/local.mjs --test-port=8938 使用，绝不接受其他站点参数。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const origin = 'http://127.0.0.1:8938';
const id = 'demo-class';
const detail = '/activities/' + id;
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--no-proxy-server'],
});
const ctx = await browser.newContext({
  serviceWorkers: 'block',
  locale: 'zh-CN',
  timezoneId: 'Asia/Shanghai',
  viewport: { width: 1360, height: 870 },
});
await ctx.route('**/*', (route) =>
  new URL(route.request().url()).origin === origin
    ? route.continue()
    : route.abort(),
);
const page = await ctx.newPage();
page.setDefaultTimeout(12000);
const main = page.locator('main');
const ctl = (name) => page.locator('#walk-' + name);
const errors = [];
const conflicts = [];
let stage = '验证临时库';
let authorized = false;
let key = '';

async function api(path, data) {
  const url = new URL(path, origin);
  assert.equal(url.origin, origin);
  const res = await ctx.request.fetch(url.href, {
    method: data ? 'POST' : 'GET',
    headers: { Origin: origin },
    data,
    maxRedirects: 0,
    timeout: 15000,
  });
  assert.equal(res.status(), 200, path + ' HTTP ' + res.status());
  const body = await res.json();
  assert.notEqual(body.ok, false, path);
  return body;
}
const demo = (action, args = {}) => api('/api/demo', { action, ...args });
const state = () => api('/api/demo');
const get = async (path) => (await api('/api' + path)).data;
async function health() {
  const h = await api('/__demo_health');
  assert.equal(h.site, 'liyuan-local-demo');
  assert.ok(h.ok && h.ready);
}
async function reset() {
  await health();
  assert.ok(authorized);
  await demo('reset');
}

// 监听浏览器实际收到的响应。不能用演示说明里的“409”替代服务端回包。
page.on('pageerror', (e) => errors.push(e.name));
page.on('response', (res) => {
  const path = new URL(res.url()).pathname;
  if (res.status() < 400 || res.status() === 401) return;
  const req = res.request();
  if (
    path === '/api' + detail + '/enrollments' &&
    req.method() === 'POST' &&
    res.status() === 409
  ) {
    const { operation, expectedRev } = req.postDataJSON();
    conflicts.push(
      res.json().then(
        ({ code, ok }) => ({ operation, expectedRev, code, ok }),
        () => null,
      ),
    );
  } else errors.push(path + ' HTTP ' + res.status());
});

const texts = {
  注册与登录: '注册账号',
  个人中心: '个人中心',
  发布活动: '发布活动',
  活动设置: '编辑活动',
  发现活动: '发现校园活动',
  场馆地图: '活动地图',
  我的收藏: '投篮体验课',
  报名冲突: '时间冲突',
  活动讨论: '第一次参加投篮体验课',
  发起人回复: '现场会准备篮球',
  报名成功: '本人已报名',
  抢位冲突: '余位 0',
  加入候补: '本人候补第 1 位',
  候补周表: '候补第 1 位',
  名单与分享: '候补第 1 位',
  退出与递补: '余位 0',
  候补转正通知: '候补转正',
  标为已读: '已读',
  正式活动票: '我的活动票',
  变更场地: '东区篮球场 2 号场',
  场地变更通知: '变更后',
  换场周表: '东区篮球场 2 号场',
  发起签到: '刷新签到码',
  参与者签到: '已签到',
  签到周表: '已签到',
  现场核对: '已到场 1 / 1 人',
  撤销签到: '已到场 0 / 1 人',
  取消体验课: '活动已取消',
  取消通知: '场地临时检修',
};
const labels = {
  waitlist_promoted: '候补转正',
  activity_changed: '活动变更',
  activity_cancelled: '活动取消',
};
const visibleText = (parent, text) =>
  parent.getByText(text, { exact: false }).first().waitFor();
const lessonLink = page.locator('a[href="' + detail + '"]');

// 同一身份还有其他活动的预置通知。接口、链接、通知类型和读状态必须同时匹配。
async function checkInbox(expected) {
  assert.equal((await state()).viewer, 'xu');
  const inbox = await get('/me/notices');
  const rows = inbox.items.filter((n) => n.activityId === id);
  const cards = main.locator('.notice-item').filter({ has: lessonLink });
  assert.equal(rows.length, Object.keys(expected).length);
  for (const [kind, read] of Object.entries(expected)) {
    const row = rows.find((n) => n.kind === kind);
    assert.equal(row?.read, read, kind);
    const card = cards.filter({
      has: page.getByText(labels[kind], { exact: true }),
    });
    await card.waitFor();
    await card.getByText(read ? '已读' : '未读', { exact: true }).waitFor();
    if (kind === 'activity_changed') {
      assert.equal(row.before.location, '东区篮球场 1 号场');
      assert.equal(row.after.location, '东区篮球场 2 号场');
      const diff = card.locator('.notice-diff');
      await visibleText(diff, row.before.location);
      await visibleText(diff, row.after.location);
    }
    if (kind === 'activity_cancelled') {
      assert.match(row.cancelReason, /场地临时检修/);
      await visibleText(card.locator('.notice-reason'), row.cancelReason);
    }
  }
  assert.equal(await cards.count(), rows.length);
  return inbox;
}

let previousInbox;
let checkedConflicts = 0;
async function checkStep(title, from) {
  stage = title + ' (' + from + ')';
  await visibleText(main, texts[title] ?? '投篮体验课');
  if (title === '发起人回复') {
    const parent = main
      .locator('.comment-thread')
      .filter({ hasText: texts.活动讨论 });
    await visibleText(parent.locator('.comment-replies'), texts.发起人回复);
    assert.equal(
      await parent
        .locator('.comment-replies > li')
        .filter({ hasText: texts.发起人回复 })
        .count(),
      1,
    );
    assert.equal((await state()).viewer, 'host');
  }
  if (title === '抢位冲突') {
    assert.equal(conflicts.length, ++checkedConflicts);
    const activity = await get(detail);
    assert.equal((await state()).viewer, 'xu');
    assert.deepEqual(await conflicts.at(-1), {
      operation: 'enroll',
      expectedRev: activity.rev - 1,
      code: 'VERSION_CONFLICT',
      ok: false,
    });
    assert.equal(activity.enrolled, 1);
    assert.equal(activity.waitlisted, 0);
    assert.equal(activity.participation.status, null);
    assert.equal(activity.participation.choice, 'WAITLIST');
    await main.getByRole('button', { name: '加入候补', exact: true }).waitFor();
    assert.match(await ctl('note').innerText(), /409/);
    assert.match(await ctl('note').innerText(), /VERSION_CONFLICT/);
  }
  if (title === '候补转正通知') {
    previousInbox = await checkInbox({ waitlist_promoted: false });
  }
  if (title === '标为已读') {
    const after = await checkInbox({ waitlist_promoted: true });
    assert.equal(after.unreadCount, previousInbox.unreadCount - 1);
    const others = (inbox) => inbox.items.filter((n) => n.activityId !== id);
    assert.deepEqual(others(after), others(previousInbox));
  }
  if (title === '场地变更通知') {
    await checkInbox({
      waitlist_promoted: from !== 'notices',
      activity_changed: false,
    });
  }
  if (title === '取消通知') {
    await checkInbox({
      waitlist_promoted: true,
      activity_changed: false,
      activity_cancelled: false,
    });
    assert.equal((await get(detail)).status, 'cancelled');
  }
  if (['候补周表', '换场周表', '签到周表'].includes(title)) {
    const card = main
      .locator('.week-event:visible')
      .filter({ has: lessonLink });
    await visibleText(card, texts[title]);
    if (title === '换场周表') await visibleText(card, '已报名');
  }
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
}

// 以页面报告的步数推进。重播可从任意位置进入，不能假定某一步的固定序号。
async function walk(from, firstTitle) {
  stage = '选择起点 ' + from;
  await page.locator('#demo-guide').click();
  await ctl('from').selectOption(from);
  await ctl('cancel').check();
  await ctl('manual').click();
  const seen = new Set();
  let previous = 0;
  let total;
  for (;;) {
    await page.waitForFunction(
      (prev) => {
        const stage = document.querySelector('#walk-stage:not([hidden])');
        const label = stage?.querySelector('#walk-count')?.textContent ?? '';
        return Number.parseInt(label, 10) > prev;
      },
      previous,
      { timeout: 30000 },
    );
    const count = await ctl('count').innerText();
    assert.match(count, /^\d+\s*\/\s*\d+$/);
    const [index, size] = count.split('/').map(Number);
    const title = (await ctl('title').innerText()).trim();
    total ??= size;
    assert.equal(size, total);
    assert.ok(index <= total && title && !seen.has(title));
    if (!previous) assert.equal(title, firstTitle);
    if (previous || from === 'all') assert.equal(index, previous + 1);
    seen.add(title);
    console.log(from, count, title);
    await checkStep(title, from);
    if (
      (from !== 'all' && !(from === 'comment' && title === '活动讨论')) ||
      index === total
    )
      break;
    previous = index;
    await ctl('next').click();
  }
  if (from === 'all') {
    assert.deepEqual(
      Object.keys(texts).filter((name) => !seen.has(name)),
      [],
    );
  }
  await ctl('exit').click();
}

async function checkCutoff() {
  stage = '候补截止前后';
  await page.goto('about:blank');
  await reset();
  await demo('switch', { id: 'ahe' });
  const ball = (await state()).activities.find((a) => a.id === 'demo-ball');
  assert.equal(ball.waiting, 1);
  for (const minutes of [61, 60, 59, 61]) {
    await demo('clock', { at: ball.startTime - minutes * 60000 });
    const activity = await get('/activities/demo-ball');
    assert.equal(activity.participation.waitlistOpen, minutes > 60);
    if (minutes <= 60) assert.equal(activity.waitlisted, 0);
  }
  assert.equal((await get('/activities/demo-ball')).waitlisted, 0);
  const notices = (await get('/me/notices')).items.filter(
    (n) => n.activityId === 'demo-ball' && n.kind === 'waitlist_expired_1h',
  );
  assert.equal(notices.length, 1);
  assert.equal((await state()).viewer, 'ahe');
}

try {
  await health();
  key = (
    await readFile(
      new URL('../.local/demo-release/local.key', import.meta.url),
      'utf8',
    )
  ).trim();
  await demo('unlock', { key });
  authorized = (await state()).unlocked;
  await reset();
  await page.goto(origin);
  await walk('all', '注册与登录');
  await walk('comment', '活动讨论');
  await walk('race', '抢位冲突');
  await walk('code', '发起签到');
  assert.equal((await get(detail)).status, 'open');
  await page.setViewportSize({ width: 375, height: 812 });
  await walk('notices', '场地变更通知');
  await checkCutoff();
  assert.deepEqual(errors, []);
  console.log('通过完整引导、抢位冲突、签到重播、移动双通知及候补截止验证。');
} catch (e) {
  const message = key ? e.message.replaceAll(key, '***') : e.message;
  console.error('验证失败', stage, message.slice(0, 550));
  process.exitCode = 1;
} finally {
  try {
    if (authorized) {
      await reset();
      await demo('lock');
    }
  } finally {
    await browser.close();
  }
}
