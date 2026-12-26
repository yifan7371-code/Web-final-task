import { chromium } from '@playwright/test';
import { check, local, sample } from '../../scripts/account-checks.mjs';
import { fillers, historical, profile, test } from './fixtures.mjs';

const field = (page, name) => page.locator('input[name="' + name + '"]');
const button = (page, name) => page.getByRole('button', { name, exact: true });
const identity = (page) => page.locator('.identity-name');
const notice = '请修改昵称，方便同学认出你。';

async function open(width, browsers) {
  const browser = await chromium.launch({
    channel: process.env.PLAYWRIGHT_CHANNEL,
  });
  browsers.push(browser);
  const page = await browser.newPage({
    viewport: { width, height: 840 },
    locale: 'zh-CN',
  });
  page.setDefaultTimeout(8000);
  return page;
}

async function signupForm(page, user) {
  await page.goto(local + '/register');
  await field(page, 'username').fill(user.username);
  await field(page, 'registerPassword').fill(user.password);
  await field(page, 'confirmPassword').fill(user.password);
}

async function verifyProfile(page, user, text, needsEdit) {
  await identity(page).waitFor();
  check((await identity(page).locator('strong').innerText()) === text);
  const body = await page.locator('body').innerText();
  check(
    body.includes('@' + user.username) && body.includes(notice) === needsEdit,
  );
}

test('注册、改名均在发送前提示并定位到昵称，改正后可以保存', async () => {
  const browsers = [];
  let stage = '注册';
  try {
    const page = await open(375, browsers);
    const user = sample();
    const statuses = [];
    let writes = 0;
    page.on('request', (req) => {
      if (['PATCH', 'POST'].includes(req.method())) writes++;
    });
    page.on('response', (res) => {
      if (['PATCH', 'POST'].includes(res.request().method()))
        statuses.push(res.status());
    });
    await signupForm(page, user);
    const input = field(page, 'nickname');
    const attempts = [
      ...fillers,
      ' \u115f\u2800\u200d ',
      '\u0301',
      '林\u202e',
      '\u200b',
      '👩🏽‍💻'.repeat(21),
    ];
    let blocked = 0;
    for (const submit of ['创建账号', '保存昵称']) {
      stage = submit;
      for (const nickname of attempts) {
        const before = writes;
        await input.fill(nickname);
        await button(page, submit).click();
        // 原版可能成功离开表单，等到错误或成功信号后统一记录，不用请求拦截代替前端校验。
        const alert = page.locator('form [role=alert]');
        await alert.or(button(page, '修改昵称')).waitFor();
        if (writes !== before) break;
        check((await alert.innerText()).includes('可见字符'));
        check(
          await input.evaluate(
            (el) =>
              el === document.activeElement &&
              el.getAttribute('aria-invalid') === 'true',
          ),
        );
        blocked++;
      }
      if (await input.isVisible()) {
        await input.fill(
          '　' + (submit === '创建账号' ? '林' : 'e\u0301👩🏽‍💻🇨🇳') + ' ',
        );
        await button(page, submit).click();
      }
      await button(page, '修改昵称').waitFor();
      if (submit === '创建账号') await button(page, '修改昵称').click();
    }
    await page.reload();
    await identity(page).waitFor();
    console.log(
      '浏览器 拦截/写请求/状态/刷新后昵称有正文',
      blocked,
      writes,
      statuses.join(','),
      /[林e]/u.test(await identity(page).locator('strong').innerText()),
    );
    check(
      blocked === attempts.length * 2 &&
        writes === 2 &&
        statuses.join() === '201,200',
    );
    await verifyProfile(page, user, 'e\u0301👩🏽‍💻🇨🇳', false);
  } catch {
    throw new Error('昵称浏览器检查未通过：' + stage);
  } finally {
    for (const browser of browsers) await browser.close();
  }
});

for (const version of ['v1', 'v2']) {
  test(
    version + ' 历史昵称双进程登录、刷新、修正、跨端回读和换号隔离',
    async ({ db }) => {
      const browsers = [];
      let stage = '准备历史资料';
      try {
        const raw = version === 'v1' ? '\u3164' : '\u2800';
        const user = await historical(db, version, raw);
        const old = profile(db, user.id);
        check(old.password_record.startsWith(version + ':'));
        const a = await open(1280, browsers);
        const b = await open(375, browsers);
        for (const page of [a, b]) {
          stage = '旧账号登录';
          await page.goto(local + '/login');
          await field(page, 'username').fill(user.username);
          await field(page, 'password').fill(user.password);
          await button(page, '登录').click();
          await page.waitForURL(local + '/me');
          await verifyProfile(page, user, '昵称暂不可见', true);
          stage = '刷新保留提示与用户名';
          await page.reload();
          await verifyProfile(page, user, '昵称暂不可见', true);
        }
        const current = profile(db, user.id);
        check(
          current.sessions === 2 &&
            current.nickname === raw &&
            current.password_record === old.password_record,
        );
        stage = '占位文字不会写入表单和数据库';
        await button(a, '修改昵称').click();
        const input = field(a, 'nickname');
        check((await input.inputValue()) === '');
        await button(a, '保存昵称').click();
        await a.locator('form [role=alert]').waitFor();
        check(profile(db, user.id).nickname === raw);
        stage = '本人修正和跨端回读';
        const updated = '林e\u0301👩🏽‍💻';
        await input.fill(updated);
        await button(a, '保存昵称').click();
        await button(a, '修改昵称').waitFor();
        await verifyProfile(a, user, updated, false);
        for (const page of [a, b]) {
          await page.reload();
          await verifyProfile(page, user, updated, false);
        }
        const changed = profile(db, user.id);
        check(
          changed.nickname === updated &&
            changed.password_record === old.password_record &&
            changed.auth_version === old.auth_version &&
            changed.sessions === 2,
        );
        stage = '换号后隔离旧资料';
        await button(a, '退出登录').click();
        await a.waitForURL(local + '/');
        const other = sample();
        await signupForm(a, other);
        await field(a, 'nickname').fill(other.nickname);
        await button(a, '创建账号').click();
        await verifyProfile(a, other, other.nickname, false);
        const body = await a.locator('body').innerText();
        check(!body.includes(user.username) && !body.includes(updated));
        await b.reload();
        await verifyProfile(b, user, updated, false);
        console.log(
          version,
          '双端会话/修正后会话',
          current.sessions,
          changed.sessions,
          '本人改名后凭据不变，换号隔离通过',
        );
      } catch {
        throw new Error('历史账号浏览器检查未通过：' + stage);
      } finally {
        for (const browser of browsers) await browser.close();
      }
    },
  );
}
