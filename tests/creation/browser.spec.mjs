import { chromium, test } from '@playwright/test';
import { resolve } from 'node:path';
import { build } from 'vite';
import {
  invisibleCases,
  textFields,
  visibleInput,
  visibleSaved,
} from './visible-text.mjs';
import { writeFile } from 'node:fs/promises';
import { check, local, sample } from '../../scripts/account-checks.mjs';
import {
  draft,
  confirmReceipt,
  confirmPublic,
  receiptPath,
} from '../../scripts/creation-checks.mjs';

async function call(page, path, status, data, method = data ? 'POST' : 'GET') {
  const result = await page.evaluate(
    async ({ path, data, method }) => {
      let res;
      try {
        res = await fetch('/api/' + path, {
          method,
          headers: data ? { 'Content-Type': 'application/json' } : {},
          body: data ? JSON.stringify(data) : undefined,
        });
      } catch {
        return { status: 0 };
      }
      return { status: res.status, ...(await res.json()) };
    },
    { path, data, method },
  );
  check(result.status === status);
  return result;
}

async function view(page, form, id) {
  // 用同一个浏览器的会话校验公开契约，再核对刷新后实际渲染的内容。
  const path = 'activities/' + id;
  const { data } = await call(page, path, 200);
  confirmPublic(data, form, id);
  const list = await call(page, 'activities', 200);
  confirmPublic(
    list.data.find((item) => item.id === id),
    form,
    id,
  );
  await page.goto(local + '/');
  const entry = page.locator('a[href="/' + path + '"]').first();
  await entry.waitFor();
  await entry.click();
  await page.waitForURL(local + '/' + path);
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await page
      .getByRole('heading', { name: form.title, exact: true })
      .waitFor();
    const detail = await page.locator('article').innerText();
    check(
      detail.includes(form.location) &&
        !detail.includes(id) &&
        !/活动编号|版本\s*\d/.test(detail) &&
        detail.includes(form.checkInEnabled ? '现场 6 位签到码' : '无需签到') &&
        detail.includes('0/' + form.capacity),
    );
  }
  return data;
}

async function profile(page, own, other) {
  await page.goto(local + '/me');
  await page.getByRole('button', { name: '发起管理' }).click();
  const panel = page.locator('.hosted-activities ul');
  await panel.getByRole('link', { name: own.title }).waitFor();
  check(!(await panel.innerText()).includes(other.title));
  check((await panel.getByRole('link').count()) === 1);
  check(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await panel.getByRole('link').click();
  await page.getByRole('heading', { name: own.title, exact: true }).waitFor();
}

// 此处单独验证创建服务。将实际 Fetch 封装仅在内存里打包，直接验证 Edge 中的校验与请求次数。
async function creationClient() {
  const output = await build({
    configFile: false,
    publicDir: false,
    logLevel: 'silent',
    resolve: { alias: { '@': resolve('src') } },
    build: {
      write: false,
      lib: {
        entry: resolve('src/services/activityCreationApi.ts'),
        formats: ['iife'],
        name: 'creationClient',
      },
    },
  });
  return [output]
    .flat()[0]
    .output.find((item) => item.type === 'chunk' && item.isEntry).code;
}

test('可见文本：窄屏 Edge 拒绝纯不可见内容，正常标题与地点显示在详情和个人中心', async () => {
  const script = await creationClient();
  const browser = await chromium.launch({
    channel: process.env.PLAYWRIGHT_CHANNEL,
  });
  let stage = '客户端校验';
  try {
    const page = await browser.newPage({
      viewport: { width: 375, height: 812 },
      locale: 'zh-CN',
    });
    page.setDefaultTimeout(6500);
    await page.goto(local + '/');
    await page.addScriptTag({ content: script });
    // 旧实现若发起请求也会被拦住，真实 D1 的拒绝与零写入另由接口测试核验。
    let sent = 0;
    await page.route('**/api/activities', (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      sent++;
      return route.abort('failed');
    });
    const invalid = textFields.flatMap((field) =>
      invisibleCases.map(({ value }) => ({ ...draft(), [field]: value })),
    );
    const blocked = await page.evaluate(async (forms) => {
      let rejected = 0;
      for (const form of forms) {
        try {
          await window.creationClient.createActivity(form);
        } catch (error) {
          if (error.status === 400 && error.code === 'INVALID_INPUT')
            rejected++;
        }
      }
      return rejected;
    }, invalid);
    console.log(
      'Edge 375px: invalid cases',
      invalid.length,
      'rejected locally',
      blocked,
      'POST attempts',
      sent,
    );
    check(blocked === invalid.length && sent === 0);
    await page.unroute('**/api/activities');
    stage = '合法文本发布';
    await call(page, 'users', 201, sample());
    const form = { ...draft(), ...visibleInput };
    const saved = await page.evaluate(
      (data) => window.creationClient.createActivity(data),
      form,
    );
    stage = '公开详情与个人中心';
    await view(page, { ...form, ...visibleSaved }, saved.activityId);
    check(
      (await page.locator('article p').first().textContent()) ===
        visibleSaved.description,
    );
    await page.goto(local + '/me');
    await page.getByRole('button', { name: '发起管理' }).click();
    const panel = page.locator('.hosted-activities');
    const link = panel.getByRole('link', {
      name: visibleSaved.title,
      exact: true,
    });
    await link.waitFor();
    check((await link.getAttribute('href')) === saved.detailPath);
    check((await panel.innerText()).includes(visibleSaved.location));
    await link.click();
    await page
      .getByRole('heading', { name: visibleSaved.title, exact: true })
      .waitFor();
  } catch {
    throw new Error('窄屏可见文本测试失败，阶段 ' + stage);
  } finally {
    await browser.close();
  }
});

test('双进程各自发布，丢失响应后原编号恢复，跨端重登只见本人发起记录', async () => {
  const browsers = [];
  const [a, b] = [sample(), sample()];
  const [sports, talk] = [draft(), draft(true)];
  let stage = '启动';
  try {
    const pages = [];
    for (const width of [1360, 375]) {
      const browser = await chromium.launch({
        channel: process.env.PLAYWRIGHT_CHANNEL,
      });
      browsers.push(browser);
      const page = await browser.newPage({
        viewport: { width, height: 812 },
        locale: 'zh-CN',
      });
      page.setDefaultTimeout(6500);
      await page.goto(local + '/');
      pages.push(page);
    }
    const [first, second] = pages;
    stage = '两端分别注册';
    await call(first, 'users', 201, a);
    await call(second, 'users', 201, b);
    stage = '真实保存后仅丢失响应';
    let committed = false;
    await first.route('**/api/activities', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      // 真实请求只发一次。先等待 D1 完成，再丢弃返回内容，模拟用户无法确认。
      const response = await route.fetch();
      committed = response.status() === 201;
      await route.abort('failed');
    });
    await call(first, 'activities', 0, sports);
    await first.unroute('**/api/activities');
    check(committed);
    await first.reload();
    const saved = confirmReceipt(
      await call(first, receiptPath(sports), 200),
      sports,
    );
    confirmReceipt(await call(first, 'activities', 200, sports), sports, saved);
    stage = '第二端扫码场次与跨账号隔离';
    const lecture = confirmReceipt(
      await call(second, 'activities', 201, talk),
      talk,
    );
    await call(second, receiptPath(sports), 404);
    await call(first, receiptPath(talk), 404);
    stage = '公开大厅与两次详情刷新';
    const rows = [];
    for (const [form, id] of [
      [sports, saved.activityId],
      [talk, lecture.activityId],
    ]) {
      const row = await view(first, form, id);
      const other = await view(second, form, id);
      check(JSON.stringify(row) === JSON.stringify(other));
      rows.push(row);
    }
    // 只保存已核对字段名单的公开数据，绝不保存账户、请求编号或会话。
    await writeFile(
      '.local/evidence/a3-4-r1/created-public.json',
      JSON.stringify(rows, null, 2),
    );
    stage = '本人摘要与详情入口';
    await profile(first, sports, talk);
    await profile(second, talk, sports);
    stage = '退出后在另一进程重新登录';
    await call(second, 'session', 200, undefined, 'DELETE');
    await call(second, 'session', 200, {
      username: a.username,
      password: a.password,
    });
    await profile(second, sports, talk);
    confirmReceipt(await call(second, receiptPath(sports), 200), sports, saved);
    console.log(
      'lost response recovered; two independent browsers, both modes, refresh and private lists verified',
    );
  } catch {
    // 避免浏览器堆栈或错误上下文包含输入字段、私有响应。
    throw new Error('活动浏览器复验失败，阶段 ' + stage);
  } finally {
    for (const browser of browsers) await browser.close();
  }
});
