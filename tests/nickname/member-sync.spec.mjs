import {
  card,
  count,
  twoClicks,
  markOne,
  markAll,
  openDay,
  exitCheck,
  changed,
  hold,
  switchAccount,
  watchOperations,
  pendingProbe,
  sent,
  inbox,
  link,
  day,
  setup,
  join,
  calendar,
  button,
} from '../creation/member-fixture.mjs';
import { expect } from '@playwright/test';
import { test } from './fixtures.mjs';
import { local, check } from '../../scripts/account-checks.mjs';
import { exitCommand } from '../../scripts/enrollment-checks.mjs';

const notices = local + '/api/me/notices';
const schedule = local + '/api/me/schedule';
const badge = (page) => page.locator('.member-badge');
const target = (id) => calendar + '?activity=' + id;
async function visiblePromotion(page, request, id, data) {
  const requests = [];
  const next = Promise.withResolvers();
  page.on('request', (r) => {
    if ([notices, schedule].includes(r.url()))
      requests.push([r.url().split('/').pop(), Date.now()]);
  });
  page.on('response', (r) => {
    if (r.url() === notices && r.status() === 200) next.resolve();
  });
  await page.evaluate(() => {
    window.events = [];
    window.observed = {};
    for (const type of ['focus', 'visibilitychange'])
      window.addEventListener(type, () => window.events.push(type));
    new MutationObserver(() => {
      if (document.querySelector('.member-badge')?.textContent === '1')
        window.observed.badge ??= Date.now();
      if (document.querySelector('.week-event.enrolled'))
        window.observed.card ??= Date.now();
    }).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
  });
  const response = await request.delete(
    local + '/api/activities/' + id + '/enrollments/me',
    { data, headers: { Origin: local } },
  );
  const start = Date.now();
  expect(response.status()).toBe(200);
  await next.promise;
  await expect(badge(page)).toHaveText('1');
  const card = page.locator('.week-event.enrolled');
  await expect.soft(card).toContainText('已报名');
  const state = await page.evaluate(() => ({
    events: window.events,
    observed: window.observed,
    visible: !document.hidden,
  }));
  console.log(
    'T05',
    JSON.stringify({
      start,
      requests: requests.map(([name, t]) => [name, t - start]),
      badge: state.observed.badge - start,
      card: state.observed.card - start,
      events: state.events,
      visible: state.visible,
    }),
  );
  check(state.visible && !state.events.length);
  await expect(page).toHaveURL(target(id));
  const before = requests.length;
  await button(page, '刷新日程').click();
  await expect(card).toContainText('已报名');
  await expect.poll(() => requests.length - before).toBe(2);
  console.log('T05 manual GET', requests.length - before);
}
test('T05 两个独立会话真实递补，第一端持续可见，无聚焦、切页或人工刷新，角标和卡片同步', async ({
  browser,
  context,
  page,
  db,
}) => {
  const other = await browser.newContext();
  try {
    const g = await setup(context);
    const former = await setup(other);
    const id = await g.event('摄影研习', 1, 10);
    await join(former.me, id);
    const eid = await join(g.me, id, 2, true);
    const ready = page.waitForResponse((r) => r.url() === notices && r.ok());
    await page.goto(target(id));
    await ready;
    await expect(page.locator('.week-event')).toBeFocused();
    await expect(page.locator('.week-event')).toContainText('候补第 1 位');
    await expect(badge(page)).toHaveCount(0);
    check(await page.evaluate(() => !document.hidden));
    await visiblePromotion(
      page,
      other.request,
      id,
      await exitCommand(former.me, id),
    );
    check(
      db.prepare('SELECT status FROM enrollments WHERE id=?').get(eid)
        .status === 'enrolled',
    );
  } finally {
    await other.close();
  }
});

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

test('R2-10 慢 GET 未完成时合并前台事件，计时器不能反复打断，完成后恢复自动检查', async ({
  page,
  context,
}) => {
  await changed(context);
  await watchOperations(page);
  await page.clock.install();
  const slow = await hold(page, notices, 'GET');
  let reads = 0;
  page.on('request', (r) => {
    if (r.url() === notices) reads++;
  });
  await page.goto(inbox);
  expect(await slow.captured).toBe(200);
  const probe = await pendingProbe(page, notices);
  try {
    await page.clock.fastForward(65000);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(await probe()).toBe(false);
    expect(reads).toBe(1);
  } finally {
    slow.release();
  }
  await expect(badge(page)).toHaveText('2');
  const next = page.waitForResponse((r) => r.url() === notices && r.ok());
  await page.clock.fastForward(10050);
  await next;
  expect(reads).toBe(2);
  await expect(badge(page)).toHaveText('2');
});

async function pendingExit(page, id, written) {
  const path = local + '/api/activities/' + id + '/enrollments/';
  const keys = [];
  const evidence = { deletes: 0, receipts: 0, saved: 0, confirmed: 0 };
  await page.route(path + 'me', async (route) => {
    if (route.request().method() !== 'DELETE') return route.continue();
    keys.push(route.request().postDataJSON().requestId);
    if (++evidence.deletes === 1) {
      if (written) evidence.saved = (await route.fetch()).status();
      return route.abort();
    }
    return route.continue();
  });
  await page.route(path + 'requests/*', async (route) => {
    keys.push(route.request().url().split('/').at(-1));
    if (++evidence.receipts === 1) return route.abort();
    const response = await route.fetch();
    evidence.confirmed = response.status();
    return route.fulfill({ response });
  });
  await openDay(page, id, '春日读书会');
  await button(page, '退出报名').click();
  await button(page, '确认退出').click();
  await expect(button(page, '核对原操作')).toBeVisible();
  return { evidence, keys };
}

async function realRename(page, context, me) {
  const other = await context.newPage();
  await other.goto(local + '/me');
  await button(other, '修改昵称').click();
  await other.locator('input[name=nickname]').fill('云杉同学');
  const session = local + '/api/session';
  const gate = await hold(page, session, 'GET');
  try {
    await button(other, '保存昵称').click();
    await expect(other.getByText('昵称已更新。')).toBeVisible();
    expect(await gate.captured).toBe(200);
    const aborted = await pendingProbe(page, session);
    await expect(page.getByText('正在确认登录状态…')).toBeVisible();
    await expect(
      page.locator('.week-feedback,.member-badge,.week-event'),
    ).toHaveCount(0);
    expect(await aborted()).toBe(false);
    const actual = await me('GET', 'session', 200);
    expect(actual.data.nickname === '云杉同学').toBe(true);
  } finally {
    gate.release();
  }
  await expect(badge(page)).toHaveText('2');
  await expect(page.locator('.week-tools')).toBeVisible();
}
for (const written of [true, false]) {
  test(
    'R2extra B 跨标签真实改名后恢复原号，' +
      (written ? '已写入仅查回执' : '未写入只按本人操作重试'),
    async ({ page, context, db }) => {
      const { id, me } = await changed(context);
      const state = () =>
        db.prepare('SELECT status FROM enrollments WHERE activity_id=?').get(id)
          .status;
      await watchOperations(page);
      const { evidence, keys } = await pendingExit(page, id, written);
      expect(state()).toBe(written ? 'withdrawn' : 'enrolled');
      expect(evidence).toEqual({
        deletes: 1,
        receipts: 1,
        saved: written ? 200 : 0,
        confirmed: 0,
      });
      await realRename(page, context, me);
      const retry = button(page, '核对原操作');
      console.log(
        'same account after checking, written, recovered, counts',
        written,
        await retry.isVisible(),
        evidence,
      );
      expect(
        await page.evaluate(
          () => !localStorage.length && !sessionStorage.length,
        ),
      ).toBe(true);
      await expect(retry).toBeEnabled();
      expect(keys).toHaveLength(2);
      await retry.click();
      if (!written) {
        await expect(retry).toBeEnabled();
        expect(state()).toBe('enrolled');
        await button(page, '按原编号重试').click();
      }
      await expect(page.getByText(/^已退出《/)).toBeFocused();
      expect(state()).toBe('withdrawn');
      expect(evidence).toEqual({
        deletes: written ? 1 : 2,
        receipts: 2,
        saved: written ? 200 : 0,
        confirmed: written ? 200 : 404,
      });
      expect(new Set(keys).size).toBe(1);
      console.log(
        'recovery counts, distinct command keys',
        evidence,
        new Set(keys).size,
      );
    },
  );
}
