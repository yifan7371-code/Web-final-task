import { test } from '../nickname/fixtures.mjs';
import { local, check } from '../../scripts/account-checks.mjs';
import { member } from '../../scripts/creation-checks.mjs';
import { act, command, createEvent } from '../../scripts/enrollment-checks.mjs';
import { edit, submit } from '../../scripts/organizer-checks.mjs';
import { register } from '../enrollment/browser-client.mjs';
import { attach, device } from './browser-fixture.mjs';

// 同两位测试参加者分天参加三场，保持正常注册限速和真实日程冲突校验。
let a, b;
test.beforeAll(async () => {
  a = await member(local);
  b = await member(local);
});
async function setup(page, day) {
  await register(page);
  const host = device(page);
  const startTime = Date.now() + day * 86400000;
  const id = await createEvent(host, {
    startTime,
    endTime: startTime + 3600000,
  });
  await act(a, id, command(1));
  await act(b, id, command(2, 'waitlist'));
  await attach(page, id);
  await page.evaluate(async () => {
    window.firstView = await window.management.preview();
    window.firstEdit = window.firstView.edit({ location: '修改后' });
    window.heldReads = {};
  });
  return { id, host, a };
}

// 只有交付时刻发生变化。先由真实服务完成读取并检查旧版本，正文原封不动交回浏览器。
async function hold(page, id, resource, rev, display = false) {
  const url =
    local + '/api/activities/' + id + (resource === 'roster' ? '/roster' : '');
  let resume, arrived;
  const ready = new Promise((resolve) => {
    arrived = resolve;
  });
  const wait = new Promise((resolve) => {
    resume = resolve;
  });
  await page.route(
    url,
    async (route) => {
      const response = await route.fetch();
      const { data } = await response.json();
      arrived(
        response.status() === 200 &&
          data.rev === rev &&
          data.status === 'open' &&
          (resource !== 'roster' ||
            data.entries.map((e) => e.status).join() === 'enrolled,waitlisted'),
      );
      await wait;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  await page.evaluate(
    ({ resource, display }) => {
      if (display) {
        window.shown = [];
        window.heldReads[resource] = window.managementExample.displayCurrent(
          window.management[resource],
          (row) => window.shown.push(row.rev),
        );
        return;
      }
      window.heldReads[resource] = window.management[resource]().then(
        (x) => 'v' + (x.activity ?? x).rev,
        (error) =>
          error.code === 'STALE_MANAGEMENT' ? 'ignored' : 'unexpected',
      );
    },
    { resource, display },
  );
  check(await ready);
  return async () => {
    resume();
    return page.evaluate((resource) => window.heldReads[resource], resource);
  };
}
async function fresh(page, rev, status = 'open') {
  check(
    await page.evaluate(
      async ({ rev, status }) => {
        const api = window.management;
        // 名单和详情可以同时读同一版，不能共用一个“最后请求编号”误杀另一个。
        const [list, view] = await Promise.all([api.roster(), api.preview()]);
        const closed = status === 'cancelled';
        return (
          !api.signal.aborted &&
          list.rev === rev &&
          view.activity.rev === rev &&
          list.status === status &&
          view.activity.status === status &&
          list.entries.length === 2 &&
          (closed
            ? list.entries.every((e) => e.status === 'cancelled_by_activity')
            : list.entries.map((e) => e.status).join() ===
              'enrolled,waitlisted')
        );
      },
      { rev, status },
    ),
  );
}

test('同一实例真实编辑和取消后再释放旧名单、旧预览，不能重新交付旧版本', async ({
  page,
  db,
}) => {
  const { id } = await setup(page, 10);
  const results = [];
  for (const rev of [3, 4]) {
    const releaseRoster = await hold(page, id, 'roster', rev);
    const releaseView = await hold(page, id, 'preview', rev);
    check(
      await page.evaluate(async (rev) => {
        const api = window.management;
        const draft =
          rev === 3
            ? window.firstEdit
            : (await api.preview()).cancel('取消联调', true);
        const response = await api.save(draft);
        return response.state === 'saved' && response.result.rev === rev + 1;
      }, rev),
    );
    const status = rev === 3 ? 'open' : 'cancelled';
    await fresh(page, rev + 1, status);
    // 成功旧回执保留当时的版本，不能覆盖第 5 版取消状态。
    if (rev === 4)
      check(
        await page.evaluate(async () => {
          const api = window.management;
          const replay = await api.save(window.firstEdit),
            receipt = await api.confirm(window.firstEdit);
          return [replay, receipt].every(
            (r) =>
              r.state === 'saved' &&
              r.result.rev === 4 &&
              r.result.status === 'open',
          );
        }),
      );
    const old = await Promise.all([releaseRoster(), releaseView()]);
    console.log(
      '真实响应延迟，保存后版本',
      rev + 1,
      '旧名单/旧预览',
      old.join('/'),
    );
    results.push(...old);
    await fresh(page, rev + 1, status);
  }
  const row = db
    .prepare('SELECT rev,status FROM activities WHERE id=?')
    .get(id);
  check(
    row.rev === 5 &&
      row.status === 'cancelled' &&
      results.every((v) => v === 'ignored'),
  );
});

test('只有保存、原号核对或冲突详情更新时，也不接受尚在路上的旧名单', async ({
  page,
}) => {
  const { id, host } = await setup(page, 11);
  const results = [];
  for (const [i, source] of [
    'save',
    'confirm',
    'conflict',
    'preview',
    'roster',
  ].entries()) {
    const rev = i + 3;
    const type = source === 'roster' ? 'preview' : 'roster';
    const release = await hold(page, id, type, rev);
    const next = edit(rev, { location: '第' + rev + '次修改' });
    if (source !== 'save') await submit(host, id, next);
    check(
      await page.evaluate(
        async ({ source, rev, next, id }) => {
          const api = window.management;
          const draft = { cmd: next, id, checkInEnabled: false };
          if (source === 'preview')
            return (await api.preview()).activity.rev === rev + 1;
          if (source === 'roster') return (await api.roster()).rev === rev + 1;
          if (source === 'conflict') {
            const result = await api.save({
              ...draft,
              cmd: { ...next, requestId: crypto.randomUUID() },
            });
            return result.state === 'conflict' && result.latest.rev === rev + 1;
          }
          const saved = await api[source](draft);
          return saved.state === 'saved' && saved.result.rev === rev + 1;
        },
        { source, rev, next, id },
      ),
    );
    const old = await release();
    console.log('已知新版来源', source, '版本', rev + 1, '旧读取', old);
    results.push(old);
    await fresh(page, rev + 1);
  }
  check(results.every((v) => v === 'ignored'));
});

test('同一版反复刷新，只忽略同类迟到读取，另一类并行成功，旧昵称不能回显', async ({
  page,
}) => {
  const { id, a } = await setup(page, 12);
  const releaseRoster = await hold(page, id, 'roster', 3);
  const releasePreview = await hold(page, id, 'preview', 3);
  await a('PATCH', 'me', 200, { nickname: '联调改名' });
  await fresh(page, 3);
  check(
    await page.evaluate(
      async () =>
        (await window.management.roster()).entries[0].nickname === '联调改名',
    ),
  );
  const old = await Promise.all([releaseRoster(), releasePreview()]);
  console.log('同版本后发先到，旧名单/旧预览', old.join('/'));
  await fresh(page, 3);
  check(old.every((v) => v === 'ignored'));
});

test('交接示例只呈现新版，冲突后重读若晚到仍要保留原草稿', async ({ page }) => {
  const { id, host } = await setup(page, 13);
  const release = await hold(page, id, 'roster', 3, true);
  await submit(host, id, edit(3, { location: '另一端刚修改' }));
  check(
    await page.evaluate(() =>
      window.managementExample.displayCurrent(window.management.roster, (row) =>
        window.shown.push(row.rev),
      ),
    ),
  );
  check((await release()) === false);
  check(await page.evaluate(() => window.shown.join() === '4'));
  // 保存第 3 版会得到真实 409。只暂停随后的第 4 版详情，再让同一实例读到第 5 版。
  let resume, arrived;
  const ready = new Promise((resolve) => {
    arrived = resolve;
  });
  const wait = new Promise((resolve) => {
    resume = resolve;
  });
  const url = local + '/api/activities/' + id;
  const intercept = async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    arrived(
      response.status() === 200 && (await response.json()).data.rev === 4,
    );
    await wait;
    await route.fulfill({ response });
  };
  await page.route(url, intercept);
  await page.evaluate(() => {
    window.conflict = window.management.save(window.firstEdit);
  });
  try {
    check(await ready);
    await submit(host, id, edit(4, { location: '最新地点' }));
    check(
      await page.evaluate(
        async () => (await window.management.roster()).rev === 5,
      ),
    );
  } finally {
    resume();
  }
  check(
    await page.evaluate(async () => {
      const r = await window.conflict;
      return (
        r.state === 'conflict' &&
        r.code === 'VERSION_CONFLICT' &&
        r.latest === null &&
        r.draft.cmd.requestId === window.firstEdit.cmd.requestId
      );
    }),
  );
  await page.unroute(url, intercept);
  await fresh(page, 5);
});
