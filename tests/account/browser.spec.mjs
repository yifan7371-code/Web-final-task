import { test, chromium } from '@playwright/test';
import { check, local, sample } from '../../scripts/account-checks.mjs';

const evidence = '.local/evidence/a2/';
const by = (page, name) => page.locator('input[name="' + name + '"]');
const button = (page, name) => page.getByRole('button', { name, exact: true });
const link = (page, name) =>
  page.getByRole('link', { name, exact: true }).first();
const visible = (page, text) =>
  page.getByText(text, { exact: true }).first().waitFor();

async function login(page, user) {
  await by(page, 'username').fill(user.username);
  await by(page, 'password').fill(user.password);
  await button(page, '登录').click();
}

async function register(page, user) {
  await page.goto(local + '/register');
  await by(page, 'username').fill(user.username);
  await by(page, 'nickname').fill(user.nickname);
  await by(page, 'registerPassword').fill(user.password);
  await by(page, 'confirmPassword').fill(user.password);
  await button(page, '创建账号').click();
  await visible(page, '@' + user.username);
}

async function browsers(task) {
  const instances = [];
  let stage = '启动';
  try {
    for (const width of [1280, 375]) {
      const browser = await chromium.launch({
        channel: process.env.PLAYWRIGHT_CHANNEL,
      });
      instances.push(browser);
      const page = await browser.newPage({
        viewport: { width, height: 840 },
        locale: 'zh-CN',
      });
      page.setDefaultTimeout(8000);
    }
    await task(
      ...instances.map((item) => item.contexts()[0].pages()[0]),
      (label) => {
        stage = label;
      },
    );
  } catch {
    // Playwright 原始调用栈和快照可能携带输入内容，只报告固定阶段。
    const paths = instances
      .map((b) => b.contexts()[0]?.pages()[0]?.url())
      .map((url) => {
        const path = url && new URL(url).pathname;
        return ['/', '/login', '/me', '/register'].includes(path)
          ? path
          : '其他路径';
      });
    throw new Error(
      '浏览器检查失败，阶段 ' + stage + '，页面 ' + paths.join('、'),
    );
  } finally {
    await Promise.all(instances.map((b) => b.close()));
  }
}

test('窄屏与桌面注册、登录回跳、双端改名、改密、退出回退及账号切换', async () => {
  await browsers(async (a, b, step) => {
    const user = sample();
    step('空表单与输入定位');
    await a.goto(local + '/register');
    await by(a, 'username').waitFor();
    await a.screenshot({
      path: evidence + 'register-empty.png',
      fullPage: true,
    });
    await button(a, '创建账号').click();
    await a.getByRole('alert').waitFor();
    check(
      await by(a, 'username').evaluate((el) => el === document.activeElement),
    );
    step('注册');
    await register(a, user);
    check(new URL(a.url()).pathname === '/me');
    await a.reload();
    await visible(a, '@' + user.username);
    step('窄屏登录前的访问保护');
    await b.goto(local + '/me');
    await by(b, 'username').waitFor();
    check(new URL(b.url()).pathname === '/login');
    await b.screenshot({
      path: evidence + 'mobile-login-empty.png',
      fullPage: true,
    });
    await b.goto(local + '/activities/campus-lecture?from=hall&week=2');
    await link(b, '登录').click();
    step('活动回跳');
    await login(b, user);
    await link(b, '个人中心').waitFor();
    check(b.url() === local + '/activities/campus-lecture?from=hall&week=2');
    await link(b, '个人中心').click();
    await visible(b, '@' + user.username);
    step('改昵称');
    await button(a, '修改昵称').click();
    await by(a, 'nickname').fill('春天同学');
    await button(a, '保存昵称').click();
    await visible(a, '昵称已更新。');
    await b.reload();
    await visible(b, '春天同学');
    await visible(b, '@' + user.username);
    check(
      await b.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await b.screenshot({
      path: evidence + 'profile-masked.png',
      fullPage: true,
      mask: [b.locator('.identity-name')],
    });
    step('改密与全部旧会话失效');
    const next = sample().password;
    await button(a, '修改密码').click();
    await by(a, 'currentPassword').fill(user.password);
    await by(a, 'newPassword').fill(next);
    await by(a, 'confirmPassword').fill(next);
    await button(a, '确认修改密码').click();
    await by(a, 'username').waitFor();
    check(a.url() === local + '/login?changed=1');
    await b.reload();
    await by(b, 'username').waitFor();
    step('重新登录与退出');
    await login(a, { ...user, password: next });
    await visible(a, '@' + user.username);
    await button(a, '退出登录').click();
    await link(a, '登录').waitFor();
    check(a.url() === local + '/');
    await a.goBack();
    check(!(await a.locator('body').innerText()).includes(user.username));
    step('切换账号');
    await register(a, sample());
    check(!(await a.locator('body').innerText()).includes(user.username));
    check(
      await a.evaluate(
        () => localStorage.length === 0 && sessionStorage.length === 0,
      ),
    );
  });
});

test('拒绝外站回跳，延迟的会话读取不能在注销后恢复私有状态', async () => {
  await browsers(async (a, b, step) => {
    const user = sample();
    step('注册和拒绝站外回跳');
    await register(a, user);
    await b.goto(
      local + '/login?next=' + encodeURIComponent('https://example.invalid'),
    );
    await login(b, user);
    await visible(b, '@' + user.username);
    check(b.url() === local + '/me');
    step('延迟旧会话');
    await b.evaluate(() => {
      const original = window.fetch;
      window.fetch = async (...args) => {
        const response = await original(...args);
        if (String(args[0]) === '/api/session' && !args[1]?.method) {
          const result = new Response(await response.text(), {
            headers: response.headers,
          });
          document.documentElement.dataset.held = 'yes';
          await new Promise((resolve) =>
            window.addEventListener('deliver-session', resolve, { once: true }),
          );
          return result;
        }
        return response;
      };
      window.dispatchEvent(new Event('focus'));
    });
    await b.waitForSelector('html[data-held=yes]');
    await button(b, '退出登录').click();
    await link(b, '登录').waitFor();
    check(b.url() === local + '/');
    await b.evaluate(() => window.dispatchEvent(new Event('deliver-session')));
    await link(b, '登录').waitFor();
    check(!(await b.locator('body').innerText()).includes(user.username));
    await b.goto(local + '/me');
    await by(b, 'username').waitFor();
  });
});
