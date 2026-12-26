import { chromium } from '@playwright/test';
import { resolve } from 'node:path';
import { build } from 'vite';
import { test } from '../nickname/fixtures.mjs';
import { register } from '../enrollment/browser-client.mjs';
import { member } from '../../scripts/creation-checks.mjs';
import { check, local } from '../../scripts/account-checks.mjs';
import { createEvent, act, command } from '../../scripts/enrollment-checks.mjs';

// 直接打包交接示例。测试不需要也不在站点增加调试入口。
async function attach(page, id) {
  if (!(await page.evaluate(() => !!window.managementExample))) {
    const bundle = await build({
      configFile: false,
      publicDir: false,
      logLevel: 'silent',
      resolve: { alias: { '@': resolve('src') } },
      build: {
        write: false,
        lib: {
          entry: resolve('docs/liuyifan/A3-4.examples.ts'),
          formats: ['iife'],
          name: 'managementExample',
        },
      },
    });
    const content = [bundle]
      .flat()[0]
      .output.find((item) => item.type === 'chunk' && item.isEntry).code;
    await page.addScriptTag({ content });
  }
  await page.evaluate((id) => {
    window.management?.dispose();
    window.cleared = false;
    window.management = window.managementExample.openManagement(id, () => {
      window.cleared = true;
    });
  }, id);
}
function device(page) {
  return (method, path, expected, data) =>
    page.evaluate(
      async ({ method, path, expected, data }) => {
        const result = await fetch('/api/' + path, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        });
        if (result.status !== expected)
          throw Error('接口 HTTP ' + result.status);
        return result.json();
      },
      { method, path, expected, data },
    );
}
async function display(page, id, fields, scan, cancelled) {
  for (const path of ['/', '/activities/' + id]) {
    await page.goto(local + path);
    await page.reload();
    const article = page.getByRole('article', {
      name: fields.title,
      exact: true,
    });
    await article.waitFor();
    await article.getByText(fields.location, { exact: true }).waitFor();
    await article
      .getByText(scan ? '现场扫码签到' : '无需签到', { exact: true })
      .waitFor();
    await article
      .getByText(cancelled ? '报名 0/2' : '报名 1/2', { exact: true })
      .waitFor();
    check(
      (await article.getByText('已取消', { exact: true }).count()) ===
        Number(cancelled),
    );
    const correct = await article.evaluate((node, fields) => {
      const when = new Intl.DateTimeFormat('zh-CN', {
        timeZone: 'Asia/Shanghai',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      });
      return (
        node.querySelector('dd').textContent ===
        when.formatRange(fields.startTime, fields.endTime)
      );
    }, fields);
    check(correct);
  }
}
test('两个独立 Edge 进程调用示例并刷新大厅、详情、本人发起摘要，核对两种签到方式和取消状态', async () => {
  const browsers = [];
  let step = '启动';
  try {
    const pages = [];
    for (const width of [1280, 375]) {
      const browser = await chromium.launch({
        channel: process.env.PLAYWRIGHT_CHANNEL,
      });
      browsers.push(browser);
      const page = await browser.newPage({
        viewport: { width, height: 812 },
        locale: 'zh-CN',
      });
      page.setDefaultTimeout(6500);
      pages.push(page);
      await register(page);
    }
    for (const scan of [false, true]) {
      const [owner, guest] = scan ? [pages[1], pages[0]] : pages;
      step = '创建与报名';
      const id = await createEvent(device(owner), {}, scan);
      await act(device(guest), id, command(1));
      const startTime = Date.now() + 86400000 * (scan ? 6 : 5);
      const fields = {
        title: scan ? '联调后的星空讲座' : '联调后的篮球约球',
        location: scan ? '北楼报告厅' : '西区篮球馆',
        startTime,
        endTime: startTime + 3600000,
        capacity: 2,
      };
      step = '查看与保存';
      await attach(owner, id);
      await attach(guest, id);
      check(
        await guest.evaluate(() =>
          window.management.roster().then(
            () => false,
            (e) => e.status === 403,
          ),
        ),
      );
      check(
        await owner.evaluate(async (fields) => {
          const api = window.management;
          const view = await api.preview();
          const list = await api.roster();
          const saved = await api.save(view.edit(fields));
          return (
            list.entries.length === 1 &&
            list.entries[0].status === 'enrolled' &&
            saved.state === 'saved' &&
            saved.result.rev === 3
          );
        }, fields),
      );
      step = '两端刷新编辑后信息';
      for (const page of pages) await display(page, id, fields, scan, false);
      step = '取消前核对与确认';
      await attach(owner, id);
      check(
        await owner.evaluate(async (title) => {
          const api = window.management,
            view = await api.preview();
          if (
            view.activity.title !== title ||
            view.cancel('测试取消', false) !== null
          )
            return false;
          const cmd = view.cancel('测试取消', true);
          const result = await api.save(cmd);
          return (
            result.state === 'saved' &&
            result.result.status === 'cancelled' &&
            (await api.confirm(cmd)).state === 'saved' &&
            (await api.roster()).entries[0].endedAs === 'enrolled'
          );
        }, fields.title),
      );
      step = '取消后重新查看及发起列表';
      for (const page of pages) await display(page, id, fields, scan, true);
      await owner.goto(local + '/me');
      await owner
        .getByRole('button', { name: '发起管理', exact: true })
        .click();
      await owner
        .locator('.hosted-activities li')
        .filter({ hasText: fields.title })
        .getByText(/已取消/)
        .waitFor();
      console.log(
        '两个进程刷新后标题、地点、日期、人数、签到及取消标记一致，签到选项',
        scan,
      );
    }
  } catch {
    throw Error('跨端核对未完成，阶段 ' + step);
  } finally {
    for (const b of browsers) await b.close();
  }
});

test('示例核对丢失响应、异常 409、回执离线、手动原号重试和真实版本冲突', async ({
  page,
  db,
}) => {
  await register(page);
  const id = await createEvent(device(page));
  await attach(page, id);
  const path = local + '/api/activities/' + id;
  let mode = '',
    writes = 0,
    reads = 0,
    refresh = 0;
  await page.route(path, async (route) => {
    if (route.request().method() !== 'PATCH') {
      refresh++;
      return route.continue();
    }
    writes++;
    if (mode === 'missing')
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        json: { ok: false, code: 'NO_SEAT', error: '意外内容' },
      });
    const res = await route.fetch();
    if (mode === 'conflict') {
      check(res.status() === 409);
      return route.fulfill({ response: res });
    }
    check(res.status() === 200);
    if (mode === 'drop' || mode === 'pending') return route.abort('failed');
    if (mode === 'malformed')
      return route.fulfill({
        status: 409,
        contentType: 'text/plain',
        body: 'invalid',
      });
    if (mode === 'wrong') {
      const body = await res.json();
      body.data.rev += 5;
      return route.fulfill({ response: res, json: body });
    }
    return route.fulfill({ response: res });
  });
  await page.route(path + '/management/requests/*', async (route) => {
    reads++;
    if (mode === 'pending') return route.abort('failed');
    return route.continue();
  });
  const count = () =>
    db
      .prepare(
        "SELECT count(*) n FROM activity_requests WHERE activity_id=? AND operation='edit'",
      )
      .get(id).n;
  for (const step of ['drop', 'malformed', 'wrong', 'pending', 'missing']) {
    mode = step;
    const before = count();
    await page.evaluate(async (location) => {
      const view = await window.management.preview();
      window.draft = view.edit({ location });
    }, '模拟地点' + step);
    writes = reads = refresh = 0;
    const state = await page.evaluate(async () => {
      const result = await window.management.save(window.draft);
      return (result.result ?? result.draft.cmd).requestId ===
        window.draft.cmd.requestId
        ? result.state
        : 'wrong';
    });
    check(
      state === (['pending', 'missing'].includes(step) ? 'pending' : 'saved'),
    );
    check(
      writes === 1 &&
        reads === 1 &&
        refresh === 0 &&
        count() === before + Number(step !== 'missing'),
    );
    console.log(
      '浏览器模拟',
      step,
      state,
      '首次写、核对、实际新增',
      writes,
      reads,
      count() - before,
    );
    mode = 'normal';
    // 原号重试由调用者明确选择。回执恢复之前若改了草稿，不能拿另一份成功来确认。
    if (state === 'pending') {
      check(
        await page.evaluate(async () => {
          const api = window.management,
            cmd = window.draft;
          const mismatch = await api.confirm({
            ...cmd,
            cmd: { ...cmd.cmd, location: '另一草稿' },
          });
          return (
            mismatch.state === 'pending' &&
            (await api.save(cmd)).state === 'saved' &&
            (await api.confirm(cmd)).state === 'saved'
          );
        }),
      );
      check(writes === 2 && count() === before + 1);
    }
  }
  const before = count();
  mode = 'conflict';
  writes = reads = refresh = 0;
  check(
    await page.evaluate(async () => {
      const api = window.management,
        d = window.draft;
      const result = await api.save({
        ...d,
        cmd: { ...d.cmd, requestId: crypto.randomUUID() },
      });
      return (
        result.state === 'conflict' &&
        result.code === 'VERSION_CONFLICT' &&
        result.latest.rev === d.cmd.expectedRev + 1 &&
        result.draft.cmd.location === d.cmd.location
      );
    }),
  );
  check(writes === 1 && reads === 0 && refresh === 1 && count() === before);
});

test('另一标签退出并换号后，迟到的真实名单不得显示，新账号重新查询返回 403', async ({
  page,
}) => {
  await register(page);
  const id = await createEvent(device(page));
  await act(await member(local), id, command(1));
  const tab = await page.context().newPage();
  await tab.goto(local + '/me');
  await tab.getByRole('button', { name: '退出登录' }).waitFor();
  await attach(page, id);
  let release, ready;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  const arrived = new Promise((resolve) => {
    ready = resolve;
  });
  const url = local + '/api/activities/' + id + '/roster';
  await page.route(
    url,
    async (route) => {
      const res = await route.fetch();
      ready((await res.json()).data?.entries?.length === 1 ? res.status() : 0);
      await held;
      await route.fulfill({ response: res }).catch(() => {});
    },
    { times: 1 },
  );
  await page.evaluate(() => {
    window.held = window.management.roster().then(
      () => false,
      () => window.management.signal.aborted,
    );
  });
  try {
    check((await arrived) === 200);
    await tab.getByRole('button', { name: '退出登录' }).click();
    await tab.waitForURL(local + '/');
    await page.waitForFunction(() => window.cleared);
    await register(tab);
  } finally {
    release();
  }
  check(await page.evaluate(() => window.held));
  await attach(page, id);
  check(
    await page.evaluate(() =>
      window.management.roster().then(
        () => false,
        (e) => e.status === 403,
      ),
    ),
  );
});
