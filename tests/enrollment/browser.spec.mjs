import { test } from '../nickname/fixtures.mjs';
import { chromium } from '@playwright/test';
import { build } from 'vite';
import { resolve } from 'node:path';
import { check, local, sample } from '../../scripts/account-checks.mjs';
import { member } from '../../scripts/creation-checks.mjs';
import { createEvent, pathFor } from '../../scripts/enrollment-checks.mjs';

async function bundle() {
  const output = await build({
    configFile: false,
    publicDir: false,
    logLevel: 'silent',
    resolve: { alias: { '@': resolve('src') } },
    build: {
      write: false,
      lib: {
        entry: resolve('src/services/enrollmentApi.ts'),
        formats: ['iife'],
        name: 'registrationClient',
      },
    },
  });
  return [output]
    .flat()[0]
    .output.find((item) => item.type === 'chunk' && item.isEntry).code;
}
async function register(page) {
  const user = sample();
  await page.goto(local + '/register');
  for (const [field, value] of Object.entries({
    username: user.username,
    nickname: user.nickname,
    registerPassword: user.password,
    confirmPassword: user.password,
  }))
    await page.locator('input[name="' + field + '"]').fill(value);
  await page.getByRole('button', { name: '创建账号', exact: true }).click();
  await page.waitForURL(local + '/me');
  await page.getByText('@' + user.username, { exact: true }).waitFor();
}
async function detail(page, id, expected) {
  await page.goto(local + '/activities/' + id);
  await page.locator('article').waitFor();
  if (expected) await page.getByText(expected, { exact: true }).waitFor();
}
async function exercise(a, b, id, db, script) {
  const path = local + '/api/' + pathFor(id);
  for (const page of [a, b]) {
    await detail(page, id);
    await page.addScriptTag({ content: script });
  }
  let issued = 0,
    confirmed = 0;
  // 拿到 workerd 已提交的响应才让网络断开。首次连核对也断网，客户端必须标记待确认。
  await a.route(
    path,
    async (route) => {
      const saved = await route.fetch();
      check(saved.status() === 201);
      issued++;
      await route.abort('failed');
    },
    { times: 1 },
  );
  await a.route(
    path + '/requests/*',
    async (route) => {
      confirmed++;
      await route.abort('failed');
    },
    { times: 1 },
  );
  const pending = await a.evaluate(async (id) => {
    const client = window.registrationClient;
    const op = client.prepareJoin(1, 'enroll');
    const answer = await client.submitEnrollment(
      id,
      op,
      new AbortController().signal,
    );
    window.originalJoin = op;
    return answer.state === 'pending' && op.requestId === answer.cmd.requestId;
  }, id);
  check(pending && issued === 1 && confirmed === 1);
  const verified = await a.evaluate(async (id) => {
    const c = window.registrationClient,
      signal = new AbortController().signal;
    const saved = await c.confirmEnrollment(id, window.originalJoin, signal);
    const replay = await c.submitEnrollment(id, window.originalJoin, signal);
    return (
      saved.state === 'saved' &&
      replay.result.enrollmentId === saved.result.enrollmentId
    );
  }, id);
  check(
    verified &&
      db
        .prepare('SELECT COUNT(*) n FROM enrollments WHERE activity_id=?')
        .get(id).n === 1,
  );
  const joined = await b.evaluate(async (id) => {
    const c = window.registrationClient,
      signal = new AbortController().signal;
    const stale = await c.submitEnrollment(
      id,
      c.prepareJoin(1, 'enroll'),
      signal,
    );
    if (
      stale.state !== 'conflict' ||
      stale.latest?.participation.choice !== 'WAITLIST' ||
      stale.cmd.operation !== 'enroll' ||
      stale.latest.waitlisted !== 0
    )
      return false;
    const next = await c.submitEnrollment(
      id,
      c.prepareJoin(stale.latest.rev, 'waitlist'),
      signal,
    );
    return next.result.status === 'waitlisted' && next.result.position === 1;
  }, id);
  check(joined);
  await detail(b, id, '本人候补第 1 位');
  await detail(a, id, '本人已报名');
  await a.addScriptTag({ content: script });
  const left = await a.evaluate(async (id) => {
    const c = window.registrationClient,
      signal = new AbortController().signal;
    const own = await c.getMyEnrollment(id, signal);
    const result = await c.submitEnrollment(id, c.prepareExit(own), signal);
    return result.result.status === 'withdrawn';
  }, id);
  check(left);
  await b.reload();
  await b.getByText('本人已报名', { exact: true }).waitFor();
  await a.reload();
  await a.locator('article').waitFor();
  const text = await a.locator('article').innerText();
  check(
    text.includes('报名 1/1') &&
      !text.includes('本人') &&
      text.includes('版本 4'),
  );
  console.log(
    '已提交后断网，原号待确认、核对及重试，409 重读后主动候补，跨端退出转正。',
  );
}
async function delayedAccountChange(page, id) {
  const tab = await page.context().newPage();
  tab.setDefaultTimeout(8000);
  await tab.goto(local + '/me');
  const logout = tab.getByRole('button', { name: '退出登录', exact: true });
  await logout.waitFor();
  let release, arrive;
  const captured = new Promise((resolve) => {
    arrive = resolve;
  });
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  await page.route(
    local + '/api/activities/' + id,
    async (route) => {
      const res = await route.fetch();
      arrive((await res.json()).data.participation.status);
      await waiting;
      await route.fulfill({ response: res }).catch(() => {});
    },
    { times: 1 },
  );
  await page.reload();
  try {
    check((await captured) === 'enrolled');
    await logout.click();
    await tab.waitForURL(local + '/');
    await page.getByRole('link', { name: '注册', exact: true }).waitFor();
    await page.locator('article').waitFor();
    check(!(await page.locator('article').innerText()).includes('本人'));
    await register(tab);
    await page.getByRole('link', { name: '个人中心', exact: true }).waitFor();
    await page.locator('article').waitFor();
  } finally {
    release();
  }
  await page.waitForLoadState('networkidle');
  check(!(await page.locator('article').innerText()).includes('本人'));
  await page.reload();
  await page.locator('article').waitFor();
  check(!(await page.locator('article').innerText()).includes('本人'));
  console.log('跨标签退出、换号后释放旧账号响应，刷新后无旧身份或参与状态。');
}
test('两个独立 Edge 进程走真实封装，成功丢包、抢位 409 重读、退出及换号迟到响应隔离', async ({
  db,
}) => {
  const browsers = [];
  let stage = '准备场次';
  try {
    const id = await createEvent(await member(local));
    const script = await bundle();
    const pages = [];
    for (const width of [1280, 375]) {
      stage = '启动及注册';
      const browser = await chromium.launch({
        channel: process.env.PLAYWRIGHT_CHANNEL,
      });
      browsers.push(browser);
      const context = await browser.newContext({
        viewport: { width, height: 850 },
        locale: 'zh-CN',
      });
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      pages.push(page);
      await register(page);
    }
    stage = '断网与跨端';
    await exercise(...pages, id, db, script);
    stage = '跨标签隔离';
    await delayedAccountChange(pages[1], id);
  } catch (error) {
    // 只打印阶段和固定代码的行号，避免报错附带输入、定位器私有值或响应。
    const line = error.stack?.match(/browser\.spec\.mjs:(\d+)/)?.[1] ?? '-';
    throw new Error(stage + ' 未通过，代码行 ' + line);
  } finally {
    await Promise.all(browsers.map((browser) => browser.close()));
  }
});
