import { test } from '../nickname/fixtures.mjs';
import { local, check } from '../../scripts/account-checks.mjs';
import { member } from '../../scripts/creation-checks.mjs';
import {
  act,
  command,
  createEvent,
  exitCommand,
  pathFor,
} from '../../scripts/enrollment-checks.mjs';
import { bundle, register } from './browser-client.mjs';

// 仅发起人复用同一登录态。四例参与者仍各自注册，所有场次按日期分隔。
let owner;
test.beforeAll(async () => {
  owner = await member(local);
});
async function scenario(day) {
  const startTime = Date.now() + day * 86400000;
  const { items } = (await owner('GET', 'me/schedule', 200)).data;
  check(
    items.every(
      (s) => s.endTime <= startTime || s.startTime >= startTime + 3600000,
    ),
  );
  return createEvent(owner, { startTime, endTime: startTime + 3600000 });
}
async function ready(page) {
  await page.setViewportSize({ width: 375, height: 812 });
  await register(page);
  await page.addScriptTag({ content: await bundle() });
}
function contradictory(row) {
  row.participation.status = 'enrolled';
  row.participation.choice = 'WITHDRAW';
}
// 仅在测试浏览器里改回包。真实空场、会话及本人记录均从本地 Pages 获取。
test('375px 详情和列表拒绝空场已报名，重试后只显示真实人数', async ({
  page,
}) => {
  const id = await scenario(2);
  await ready(page);
  const own = await page.request.get(local + '/api/' + pathFor(id) + '/me');
  check(own.status() === 404);
  const checks = [];
  for (const detail of [true, false]) {
    const suffix = detail ? '/' + id : '';
    const url = local + '/api/activities' + suffix;
    let touched = 0;
    const intercept = async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      const row = detail ? body.data : body.data.find((a) => a.id === id);
      check(
        row.enrolled === 0 &&
          row.capacity === 1 &&
          row.participation.status === null,
      );
      touched++;
      contradictory(row);
      await route.fulfill({ response: res, json: body });
    };
    await page.route(url, intercept);
    await page.goto(detail ? local + '/activities/' + id : local + '/');
    await page.waitForLoadState('networkidle');
    const text = await page.locator('main').innerText();
    const retry = page.getByRole('button', { name: '重新加载' });
    const offered = await retry.isVisible();
    const wrong = text.includes('本人已报名');
    console.log(
      detail ? '详情' : '列表',
      '真实本人 404，模拟空场已报名，显示 0/1、本人已报名、可重试',
      text.includes('报名 0/1'),
      wrong,
      offered,
    );
    checks.push(
      touched > 0 &&
        !wrong &&
        offered &&
        text.includes('格式异常') &&
        (await page.locator('article').count()) === 0,
    );
    await page.unroute(url, intercept);
    if (offered) {
      await retry.click();
      const article = detail
        ? page.locator('article')
        : page
            .locator('article')
            .filter({ has: page.locator('a[href="/activities/' + id + '"]') });
      await article.waitFor();
      const actual = await article.innerText();
      checks.push(
        actual.includes('报名 0/1') && !actual.includes('本人已报名'),
      );
    }
  }
  check(checks.every(Boolean));
});

function counts(db, id) {
  const count = (table) =>
    db
      .prepare('SELECT count(*) n FROM ' + table + ' WHERE activity_id=?')
      .get(id).n;
  return [
    count('enrollments'),
    count('activity_requests'),
    count('enrollment_notifications'),
  ];
}
// 记录浏览器实际发出的次数。只统计请求及比较编号，不把编号、Cookie 和原响应写入日志。
async function simulate(page, db, id, mode, rev = 1, position = null) {
  const path = local + '/api/' + pathFor(id);
  const detail = local + '/api/activities/' + id;
  let writes = 0,
    lookups = 0,
    refreshes = 0,
    server = '未写入',
    realPosition = null,
    original,
    matched = true;
  const before = counts(db, id);
  const post = async (route) => {
    writes++;
    original = route.request().postDataJSON().requestId;
    if (mode.startsWith('absent'))
      return route.fulfill({
        status: 409,
        contentType: 'text/plain',
        body: 'bad',
      });
    const res = await route.fetch();
    server = res.status();
    const value = await res.json();
    realPosition = value.data?.position ?? null;
    if (mode === 'position') {
      value.data.position = position;
      return route.fulfill({ response: res, json: value });
    }
    if (mode === 'unknown')
      return route.fulfill({
        status: 409,
        json: { ok: false, code: 'OTHER', error: '不明原因' },
      });
    if (mode === 'broken' || mode === 'broken-twice')
      return route.fulfill({
        status: 409,
        contentType: 'text/html',
        body: 'bad',
      });
    return route.fulfill({ response: res });
  };
  const get = async (route) => {
    lookups++;
    matched =
      matched && route.request().url() === path + '/requests/' + original;
    if (mode === 'broken-twice')
      return route.fulfill({
        status: 409,
        json: { ok: false, code: 'VERSION_CONFLICT', error: '不应当作回执' },
      });
    if (mode === 'absent-offline') return route.abort('failed');
    return route.continue();
  };
  const refresh = async (route) => {
    refreshes++;
    const res = await route.fetch();
    const body = await res.json();
    if (mode === 'contradiction') body.data.participation.choice = 'ENROLL';
    await route.fulfill({ response: res, json: body });
  };
  await page.route(path, post);
  await page.route(path + '/requests/*', get);
  await page.route(detail, refresh);
  let result;
  try {
    result = await page.evaluate(
      async ({ id, mode, rev }) => {
        const c = window.registrationClient;
        const cmd = c.prepareJoin(
          rev,
          mode === 'position' ? 'waitlist' : 'enroll',
        );
        window.trialCommand = cmd;
        try {
          const answer = await c.submitEnrollment(
            id,
            cmd,
            new AbortController().signal,
            1,
          );
          const returned = answer.cmd ?? answer.result;
          return {
            state: answer.state,
            position: answer.result?.position ?? null,
            same:
              returned?.requestId === cmd.requestId &&
              returned?.operation === cmd.operation,
            choice: answer.latest?.participation.choice ?? null,
            retry: answer.message?.includes('重新加载'),
            code: answer.code,
          };
        } catch {
          return { state: 'threw' };
        }
      },
      { id, mode, rev },
    );
  } finally {
    await page.unroute(path, post);
    await page.unroute(path + '/requests/*', get);
    await page.unroute(detail, refresh);
  }
  const delta = counts(db, id).map((n, i) => n - before[i]);
  console.log(
    'Edge 模拟',
    mode,
    position,
    '真实 HTTP/顺位',
    server,
    realPosition,
    '写/原号核对/重读',
    writes,
    lookups,
    refreshes,
    '状态/顺位',
    result.state,
    result.position,
    '报名、回执、通知增量',
    delta.join('/'),
  );
  check(matched && writes === 1);
  return {
    ...result,
    delta: delta.join(),
    server,
    realPosition,
    lookups,
    refreshes,
  };
}

test('真实候补第 1 位被替换成第 6 位或超过原上限，自动核对一次，转正后仍可核对原回执', async ({
  page,
  db,
}) => {
  await ready(page);
  const passed = [];
  for (const [i, position] of [6, 2, 0, -1, 1.5].entries()) {
    const id = await scenario(i + 3);
    await act(owner, id, command(1));
    const r = await simulate(page, db, id, 'position', 2, position);
    passed.push(
      r.same &&
        r.server === 201 &&
        r.realPosition === 1 &&
        r.lookups === 1 &&
        r.refreshes === 0 &&
        r.delta === '1,1,0' &&
        r.state === 'saved' &&
        r.position === 1,
    );
    await act(owner, id, await exitCommand(owner, id), 200);
    const historic = await page.evaluate(async (id) => {
      const c = window.registrationClient;
      const own = await c.getMyEnrollment(id, new AbortController().signal);
      const receipt = await c.confirmEnrollment(
        id,
        window.trialCommand,
        new AbortController().signal,
        1,
      );
      return (
        own.status === 'enrolled' &&
        receipt.result?.status === 'waitlisted' &&
        receipt.result.position === 1
      );
    }, id);
    check(historic && counts(db, id).join() === '2,4,1');
  }
  check(passed.every(Boolean));
});

test('实际已写入和未写入的异常 409 一律查原号，不自动补发，核对失败仍待确认', async ({
  page,
  db,
}) => {
  await ready(page);
  const passed = [];
  for (const [i, mode] of [
    'broken',
    'unknown',
    'broken-twice',
    'absent',
    'absent-offline',
  ].entries()) {
    const id = await scenario(i + 9);
    const r = await simulate(page, db, id, mode);
    const saved = !mode.startsWith('absent');
    const expected = saved && mode !== 'broken-twice' ? 'saved' : 'pending';
    passed.push(
      r.state === expected &&
        r.same &&
        r.lookups === 1 &&
        r.refreshes === 0 &&
        r.delta === (saved ? '1,1,0' : '0,0,0') &&
        r.server === (saved ? 201 : '未写入'),
    );
    const actual = await page.evaluate(
      async (id) =>
        (
          await window.registrationClient.confirmEnrollment(
            id,
            window.trialCommand,
            new AbortController().signal,
          )
        ).state,
      id,
    );
    check(actual === (saved ? 'saved' : 'pending'));
  }
  check(passed.every(Boolean));
});
test('正常 409 只读详情不自动候补，矛盾详情不用于展示', async ({
  page,
  db,
}) => {
  await ready(page);
  const id = await scenario(15);
  await act(owner, id, command(1));
  for (const [mode, rev] of [
    ['stale', 1],
    ['full', 2],
    ['contradiction', 1],
  ]) {
    const r = await simulate(page, db, id, mode, rev);
    check(
      r.server === 409 &&
        r.state === 'conflict' &&
        r.same &&
        r.lookups === 0 &&
        r.refreshes === 1 &&
        r.delta === '0,0,0',
    );
    check(r.code === (rev === 1 ? 'VERSION_CONFLICT' : 'NO_SEAT'));
    check(r.choice === (mode === 'contradiction' ? null : 'WAITLIST'));
    if (mode === 'contradiction') check(r.retry);
  }
});
