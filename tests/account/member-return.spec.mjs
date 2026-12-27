import { expect } from '@playwright/test';
import { test } from '../nickname/fixtures.mjs';
import { details } from '../../scripts/enrollment-checks.mjs';
import { member } from '../../scripts/creation-checks.mjs';
import { local, sample } from '../../scripts/account-checks.mjs';
import {
  changed,
  setup,
  join,
  leave,
  dbState,
  count,
  calendar,
  inbox,
  button,
  link,
  login,
} from '../creation/member-fixture.mjs';

const fill = (page, name, value) =>
  page.locator('input[name=' + name + ']').fill(value);
async function enter(page, url, existing) {
  const user = existing ?? sample();
  await page.goto(url);
  await page.waitForURL(/login\?next=/);
  if (!existing) await link(page, '注册账号').click();
  await fill(page, 'username', user.username);
  if (existing) await fill(page, 'password', user.password);
  else {
    await fill(page, 'nickname', '夏日同学');
    await fill(page, 'registerPassword', user.password);
    await fill(page, 'confirmPassword', user.password);
  }
  await button(page, existing ? '登录' : '创建账号').click();
  await expect(page).toHaveURL(url);
}
async function afterPasswordChange(page, user) {
  await link(page, '个人中心').click();
  await button(page, '修改密码').click();
  const next = sample().password;
  await fill(page, 'currentPassword', user.password);
  await fill(page, 'newPassword', next);
  await fill(page, 'confirmPassword', next);
  await button(page, '确认修改密码').click();
  await expect(page).toHaveURL(local + '/login?changed=1');
  await page.goBack();
  await expect(page).toHaveURL(/login\?next=/);
  await expect(
    page.locator('.week-event,.notice-item,.member-badge,.identity-name'),
  ).toHaveCount(0);
}
test('R2-04/11/12 通知与指定周分别登录、注册回跳，修改密码后跨会话与历史隔离', async ({
  browser,
  page,
  context,
}) => {
  const { start, user } = await changed(context);
  const other = await browser.newContext();
  try {
    await login(other, user);
    const tab = await other.newPage();
    await tab.goto(inbox);
    await expect(tab.locator('.member-badge')).toHaveText('2');
    const week = calendar + '?week=' + start;
    for (const url of [inbox, week]) {
      await context.clearCookies();
      await enter(page, url, user);
      await expect(page.locator('.member-badge')).toHaveText('2');
      await expect(
        page.locator(url === inbox ? '.notice-item' : '.week-event'),
      ).toHaveCount(url === inbox ? 2 : 1);
    }
    await afterPasswordChange(page, user);
    const stale = tab.waitForResponse(
      (r) => r.url() === local + '/api/session' && r.status() === 401,
    );
    await tab.reload();
    await stale;
    await expect(tab).toHaveURL(/login\?next=/);
    await expect(tab.locator('.member-badge,.notice-item')).toHaveCount(0);
    for (const url of [inbox, week]) {
      await context.clearCookies();
      await enter(page, url);
      await expect(
        page.getByText(url === inbox ? '暂时没有通知' : '这周还没有活动'),
      ).toBeVisible();
      await expect(
        page.locator('.member-badge,.notice-item,.week-event'),
      ).toHaveCount(0);
    }
  } finally {
    await other.close();
  }
});

const notices = local + '/api/me/notices',
  schedule = local + '/api/me/schedule';
async function orderReads(page, holdAgenda) {
  const requests = [];
  page.on('request', (r) => {
    if ([schedule, notices].includes(r.url())) requests.push(r.url());
  });
  await page.addInitScript(
    ({ holdAgenda, notices, schedule }) => {
      const start = window.fetch;
      const gate = (window.pair = {
        waiting: Promise.withResolvers(),
        send: Promise.withResolvers(),
        snapshot: Promise.withResolvers(),
        deliver: Promise.withResolvers(),
      });
      let firstNotice = true,
        firstSchedule = true;
      window.fetch = async (url, init) => {
        const full = new URL(url, location.href).href;
        if (full === notices && firstNotice) {
          firstNotice = false;
          gate.waiting.resolve();
          await gate.send.promise;
        }
        const response = await start(url, init);
        if (full === schedule && firstSchedule) {
          firstSchedule = false;
          gate.snapshot.resolve((await response.clone().json()).data.items[0]);
          if (holdAgenda) await gate.deliver.promise;
        }
        return response;
      };
    },
    { holdAgenda, notices, schedule },
  );
  return { requests };
}
async function promoteBetween(page, g, former, id, eid, db, holdAgenda, gate) {
  const url = calendar + '?activity=' + id;
  const card = page.locator('.week-event');
  await page.goto(url);
  await page.evaluate(() => window.pair.waiting.promise);
  const first = await page.evaluate(() => window.pair.snapshot.promise);
  expect([first.status, first.position, first.enrollmentId === eid]).toEqual([
    'waitlisted',
    1,
    true,
  ]);
  if (!holdAgenda) {
    await expect(card).toBeFocused();
    await expect(card).toContainText('候补第 1 位');
    await button(page, '上一周').focus();
  } else await expect(page.getByText('正在读取日程…')).toBeVisible();
  await page.evaluate(() => {
    window.changes = [];
    for (const type of ['focus', 'visibilitychange'])
      window.addEventListener(type, () => window.changes.push(type));
  });
  await leave(former, id);
  expect(dbState(db, eid)).toBe('enrolled');
  expect(count(db, g.uid)).toBe(1);
  const fresh = page.waitForResponse((r) => r.url() === notices && r.ok());
  expect(gate.requests.filter((r) => r === notices)).toHaveLength(0);
  await page.evaluate(() => window.pair.send.resolve());
  const reply = (await (await fresh).json()).data;
  expect(reply.items[0].kind).toBe('waitlist_promoted');
  await expect(page.locator('.member-badge')).toHaveText('1');
  if (holdAgenda) await expect(page.getByText('正在读取日程…')).toBeVisible();
  await page.evaluate(() => window.pair.deliver.resolve());
  await expect(card).toBeVisible();
  const repeat = page.waitForResponse((r) => r.url() === notices && r.ok());
  await expect.soft(card).toContainText('已报名');
  await repeat;
  await expect(page).toHaveURL(url);
  const reads = gate.requests.filter((x) => x === schedule).length;
  const stayed = await page.evaluate(
    () => !document.hidden && window.changes.length === 0,
  );
  console.log(
    'first pair heldAgenda, unread, card, schedule GET, stayed',
    holdAgenda,
    reply.unreadCount,
    await card.locator('.week-status').textContent(),
    reads,
    stayed,
  );
  expect([reads, stayed]).toEqual([2, true]);
  await expect(card).toContainText('已报名');
  if (holdAgenda) await expect(card).toBeFocused();
  else await expect(button(page, '上一周')).toBeFocused();
}
async function checkRejoin(page, g, former, id, gate) {
  await g.me('PATCH', 'me/notices', 200, {});
  await leave(g.me, id);
  await join(former, id, (await details(former, id)).rev);
  await join(g.me, id, (await details(g.me, id)).rev, true);
  const before = gate.requests.filter((x) => x === schedule).length;
  const fresh = page.waitForResponse((r) => r.url() === notices && r.ok());
  await page.reload();
  await page.evaluate(() => {
    window.pair.send.resolve();
    window.pair.deliver.resolve();
  });
  expect((await (await fresh).json()).data.items[0].read).toBe(true);
  await expect(page.locator('.week-event')).toBeFocused();
  await expect(page.locator('.week-event')).toContainText('候补第 1 位');
  await expect(page.locator('.member-badge')).toHaveCount(0);
  await page.waitForLoadState('networkidle');
  expect(gate.requests.filter((x) => x === schedule).length - before).toBe(1);
}
for (const held of [false, true]) {
  test(
    'R2-05/10 初次通知先暂停发送，真实递补后' +
      (held ? '先显示角标再释放较早取得的日程' : '先显示候补再取得转正通知') +
      '，历史重报只读一次',
    async ({ context, page, db }) => {
      const g = await setup(context),
        former = await member(local);
      const id = await g.event('天文交流会', 1, 15);
      await join(former, id);
      const eid = await join(g.me, id, 2, true);
      const gate = await orderReads(page, held);
      try {
        await promoteBetween(page, g, former, id, eid, db, held, gate);
      } finally {
        await page.evaluate(() => {
          window.pair.send.resolve();
          window.pair.deliver.resolve();
        });
      }
      await checkRejoin(page, g, former, id, gate);
    },
  );
}
