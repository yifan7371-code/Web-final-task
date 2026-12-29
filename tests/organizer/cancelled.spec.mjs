import { test } from '../nickname/fixtures.mjs';
import { check, local } from '../../scripts/account-checks.mjs';
import { member } from '../../scripts/creation-checks.mjs';
import { act, command, createEvent } from '../../scripts/enrollment-checks.mjs';
import { cancel, submit } from '../../scripts/organizer-checks.mjs';
import { register } from '../enrollment/browser-client.mjs';
import { attach, device, expectAbsentFromHall } from './browser-fixture.mjs';

const article = (page, title = '取消提示联调') =>
  page.getByRole('article', { name: title, exact: true });
async function fullEvent(host, first, waiting, title = '取消提示联调') {
  const id = await createEvent(host, { capacity: 2, title });
  await act(first, id, command(1));
  await act(await member(local), id, command(2));
  await act(waiting, id, command(3, 'waitlist'));
  return id;
}

async function inspect(page, id, role, closed) {
  let total = 0,
    hidden = 0,
    wrongSeats = 0,
    stopped = 0,
    buttons = 0;
  for (const path of ['/', '/activities/' + id]) {
    await page.goto(local + path);
    for (const again of [false, true]) {
      if (again) await page.reload();
      await page
        .getByRole('link', {
          name: role === '访客' ? '登录' : '个人中心',
          exact: true,
        })
        .waitFor();
      total++;
      if (closed && path === '/') {
        await expectAbsentFromHall(page, id);
        hidden++;
        continue;
      }
      const item = article(page);
      await item
        .getByText(closed ? '报名 0/2' : '报名 2/2', { exact: true })
        .waitFor();
      const text = await item.innerText();
      check(text.includes(closed ? '候补 0/1' : '候补 1/1'));
      check(text.includes('本人已报名') === (!closed && role === '正式'));
      check(text.includes('本人候补第 1 位') === (!closed && role === '候补'));
      if (!closed) check(text.includes('余位 0') && !text.includes('已取消'));
      else {
        check(text.includes('已取消'));
        wrongSeats += Number(text.includes('余位'));
        stopped += Number(
          text.includes('报名已停止') && !text.includes('暂未开放报名'),
        );
        buttons += await item
          .getByRole('button', { name: '报名', exact: true })
          .count();
      }
    }
  }
  return { total, hidden, wrongSeats, stopped, buttons };
}

test('四种身份刷新后大厅隐藏已取消活动，详情停止报名且不展示余位或报名操作', async ({
  browser,
}) => {
  const pages = [];
  try {
    for (const role of ['发起人', '正式', '候补', '访客']) {
      const page = await browser.newPage({ locale: 'zh-CN' });
      pages.push(page);
      if (role !== '访客') await register(page);
    }
    const [host, first, waiting] = pages.map(device);
    const id = await fullEvent(host, first, waiting);
    const checks = [];
    for (const closed of [false, true]) {
      if (closed) await submit(host, id, cancel(4));
      for (const width of [375, 1360]) {
        const results = await Promise.all(
          pages.map(async (page, i) => {
            await page.setViewportSize({ width, height: 820 });
            return inspect(
              page,
              id,
              ['发起人', '正式', '候补', '访客'][i],
              closed,
            );
          }),
        );
        const sum = (key) => results.reduce((s, r) => s + r[key], 0);
        console.log(
          '真实页面',
          width,
          closed ? '取消' : '开放',
          '检查/大厅隐藏/仍提示余位/详情停止报名/报名按钮',
          sum('total'),
          sum('hidden'),
          sum('wrongSeats'),
          sum('stopped'),
          sum('buttons'),
        );
        if (closed)
          checks.push(
            sum('total') === 16 &&
              sum('hidden') === 8 &&
              !sum('wrongSeats') &&
              sum('stopped') === 8 &&
              !sum('buttons'),
          );
      }
    }
    check(checks.length === 2 && checks.every(Boolean));
  } finally {
    for (const page of pages) await page.close();
  }
});

// 对照真实 D1 原记录，只在内存比较。替换发生在浏览器，不改动库或服务端。
const state = (db) =>
  JSON.stringify(
    [
      'activities',
      'enrollments',
      'activity_requests',
      'enrollment_results',
      'enrollment_notifications',
      'enrollment_epoch',
    ].map((t) => db.prepare('SELECT * FROM ' + t + ' ORDER BY rowid').all()),
  );
function inject(row, mode) {
  const mine = row.participation;
  check(
    row.status === 'cancelled' &&
      row.enrolled === 0 &&
      row.waitlisted === 0 &&
      mine.status === null &&
      mine.position === null &&
      !mine.waitlistOpen,
  );
  check(
    mine.choice ===
      (row.eligibility === 'AUTHENTICATED' ? 'CANCELLED' : 'LOGIN_REQUIRED'),
  );
  if (mode.endsWith('正式')) {
    row.enrolled = 1;
    row.remaining = row.capacity - 1;
  } else row.waitlisted = 1;
  if (mode === '本人正式') mine.status = 'enrolled';
  if (mode === '本人候补') {
    mine.status = 'waitlisted';
    mine.position = 1;
  }
}
const modes = ['本人正式', '本人候补', '仅正式', '仅候补'];
test('模拟取消后混入旧占位，公共列表和详情拒绝并可重新读取，真实记录未变', async ({
  page,
  db,
  browser,
}) => {
  await register(page);
  const host = device(page);
  const title = '取消后异常占位联调';
  const id = await fullEvent(
    host,
    await member(local),
    await member(local),
    title,
  );
  await submit(host, id, cancel(4));
  const before = state(db),
    results = [];
  const guest = await browser.newPage({ locale: 'zh-CN' });
  try {
    for (const view of [page, guest]) {
      for (const detail of [false, true]) {
        const suffix = detail ? '/' + id : '',
          url = local + '/api/activities' + suffix;
        const cases = view === guest ? modes.slice(2) : modes;
        for (const mode of cases) {
          let count = 0;
          const intercept = async (route) => {
            const res = await route.fetch();
            const body = await res.json();
            inject(
              detail ? body.data : body.data.find((a) => a.id === id),
              mode,
            );
            count++;
            await route.fulfill({ response: res, json: body });
          };
          await view.route(url, intercept);
          await view.goto(detail ? local + '/activities/' + id : local + '/');
          await view
            .getByRole('link', {
              name: view === guest ? '登录' : '个人中心',
              exact: true,
            })
            .waitFor();
          await view
            .locator('main .query-notice [role=alert],main article')
            .first()
            .waitFor();
          const retry = view.getByRole('button', { name: '重新加载' });
          const text = await view.locator('main').innerText();
          const denied =
            count > 0 &&
            (await retry.isVisible()) &&
            text.includes('格式异常') &&
            !(await article(view, title).count()) &&
            !/本人已报名|本人候补第/.test(text);
          await view.unroute(url, intercept);
          if (denied) await retry.click();
          else await view.reload();
          if (detail) {
            const item = article(view, title);
            await item.getByText('报名 0/2', { exact: true }).waitFor();
            await item.getByText('候补 0/1', { exact: true }).waitFor();
          } else await expectAbsentFromHall(view, id);
          const recovered = !(await retry.isVisible());
          console.log(
            '本地模拟',
            view === guest ? '访客' : '登录',
            detail ? '详情' : '列表',
            mode,
            '拒绝/恢复',
            denied,
            recovered,
          );
          results.push(denied && recovered);
        }
      }
    }
  } finally {
    await guest.close();
  }
  const same = state(db) === before;
  console.log('真实业务表不变', same);
  check(same && results.length === 12 && results.every(Boolean));
});

async function guarded(page, url, resource, mutate) {
  let touched = 0;
  const intercept = async (route) => {
    const res = await route.fetch(),
      body = await res.json();
    mutate(body.data);
    touched++;
    await route.fulfill({ response: res, json: body });
  };
  await page.route(url, intercept);
  const result = await page.evaluate(async (resource) => {
    try {
      await window.management[resource]();
      return 'accepted';
    } catch (e) {
      return e.code === 'INVALID_RESPONSE' ? 'rejected' : 'other';
    }
  }, resource);
  await page.unroute(url, intercept);
  const fresh = await page.evaluate(async (resource) => {
    const v = await window.management[resource]();
    return (v.activity ?? v).status;
  }, resource);
  check(touched === 1);
  return { result, fresh };
}
test('示例拒绝开放名单中的取消历史、取消名单的有效记录和矛盾预览，可重新读取', async ({
  page,
  db,
}) => {
  await register(page);
  const host = device(page),
    id = await fullEvent(host, await member(local), await member(local));
  await attach(page, id);
  const url = local + '/api/activities/' + id;
  let before = state(db);
  const open = await guarded(page, url + '/roster', 'roster', (list) => {
    check(list.status === 'open' && list.entries[0].status === 'enrolled');
    Object.assign(list.entries[0], {
      status: 'cancelled_by_activity',
      endedAs: 'enrolled',
    });
  });
  check(open.fresh === 'open' && before === state(db));
  await submit(host, id, cancel(4));
  before = state(db);
  const checks = [open.result];
  for (const status of ['enrolled', 'waitlisted']) {
    const item = await guarded(page, url + '/roster', 'roster', (list) => {
      const entry = list.entries.find((e) => e.endedAs === status);
      check(entry.status === 'cancelled_by_activity');
      Object.assign(entry, {
        status,
        endedAs: null,
        position: status === 'waitlisted' ? 1 : null,
      });
    });
    check(item.fresh === 'cancelled');
    checks.push(item.result);
  }
  for (const mode of modes) {
    const item = await guarded(page, url, 'preview', (row) =>
      inject(row, mode),
    );
    check(item.fresh === 'cancelled');
    checks.push(item.result);
  }
  console.log(
    '模拟名单 3 组、预览 4 组',
    checks.join('/'),
    '恢复后真实记录不变',
    before === state(db),
  );
  check(before === state(db) && checks.every((r) => r === 'rejected'));
});
