import { test, chromium } from '@playwright/test';
import { check, local, sample } from '../../scripts/account-checks.mjs';

const evidence = '.local/evidence/a3-4-r1/';
const by = (page, name) => page.locator('input[name="' + name + '"]');
const button = (page, name) => page.getByRole('button', { name, exact: true });
const link = (page, name) =>
  page.getByRole('link', { name, exact: true }).first();
const visible = (page, text) =>
  page.getByText(text, { exact: true }).first().waitFor();

// 先让请求在真实 D1 上完成，只扣住回包，确保每轮都能复现操作交叠。
async function holdWrite(page, path, method) {
  let release;
  let arrived;
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  const captured = new Promise((resolve) => {
    arrived = resolve;
  });
  await page.route('**/api/' + path, async (route) => {
    if (route.request().method() !== method) return route.continue();
    const response = await route.fetch();
    arrived(response.status());
    await waiting;
    await route.fulfill({ response });
  });
  return { release, captured };
}

async function sessionStatus(page) {
  return page.evaluate(
    async () => (await fetch('/api/session', { cache: 'no-store' })).status,
  );
}

test('保存昵称时明确禁用退出，完成后只注销一次并隔离回退', async () => {
  await browsers(async (page, _, step) => {
    const user = sample();
    await register(page, user);
    await link(page, '发现活动').click();
    await link(page, '个人中心').click();
    await button(page, '修改昵称').click();
    await by(page, 'nickname').fill('青石同学');
    const delayed = await holdWrite(page, 'me', 'PATCH');
    let deletes = 0;
    page.on('request', (req) => {
      if (req.method() === 'DELETE' && req.url() === local + '/api/session')
        deletes++;
    });
    step('保存中退出的可用性和请求次数');
    await button(page, '保存昵称').click();
    check((await delayed.captured) === 200);
    const logout = button(page, '退出登录');
    const disabled = await logout.isDisabled();
    // DOM 原生点击会服从 disabled；自动等待按钮恢复将错过本次复现。
    await logout.evaluate((el) => el.click());
    const status = await sessionStatus(page);
    console.log(
      'PATCH pending; disabled=%s DELETE=%d session=%d profile=%s',
      disabled,
      deletes,
      status,
      page.url() === local + '/me',
    );
    try {
      check(
        disabled &&
          deletes === 0 &&
          status === 200 &&
          page.url() === local + '/me',
      );
      await visible(page, '正在保存昵称，请稍后再退出。');
      check(await button(page, '取消').isDisabled());
    } finally {
      delayed.release();
    }
    step('保存完成后注销与回退');
    await visible(page, '昵称已更新。');
    await logout.click();
    await page.waitForURL(local + '/');
    check(deletes === 1 && (await sessionStatus(page)) === 401);
    await page.goBack();
    await page.waitForLoadState();
    check(!(await page.locator('body').innerText()).includes(user.username));
    await page.goto(local + '/me');
    await by(page, 'username').waitFor();
    check(new URL(page.url()).pathname === '/login');
  });
});

test('退出断网可重试，退出等待期间禁止提交昵称与改密', async () => {
  await browsers(async (page, _, step) => {
    await register(page, sample());
    step('退出失败保留重试入口');
    await page.route('**/api/session', (route) => route.abort('failed'), {
      times: 1,
    });
    await button(page, '退出登录').click();
    await page.getByRole('alert').waitFor();
    check((await sessionStatus(page)) === 200);
    const delayed = await holdWrite(page, 'session', 'DELETE');
    step('退出重试与改密互斥');
    await button(page, '退出登录').click();
    check((await delayed.captured) === 200);
    try {
      check(await button(page, '修改密码').isDisabled());
      check(await button(page, '修改昵称').isDisabled());
    } finally {
      delayed.release();
    }
    await page.waitForURL(local + '/');
    check((await sessionStatus(page)) === 401);
  });
});

test('修改密码期间禁用退出与取消，成功只回重新登录页', async () => {
  await browsers(async (page, _, step) => {
    const user = sample();
    await register(page, user);
    step('改密与退出互斥');
    const delayed = await holdWrite(page, 'me/password', 'PUT');
    const next = sample().password;
    await button(page, '修改密码').click();
    await by(page, 'currentPassword').fill(user.password);
    await by(page, 'newPassword').fill(next);
    await by(page, 'confirmPassword').fill(next);
    await button(page, '确认修改密码').click();
    check((await delayed.captured) === 200);
    try {
      check(await button(page, '退出登录').isDisabled());
      check(await button(page, '取消').isDisabled());
      await visible(page, '正在修改密码，请稍后再退出。');
    } finally {
      delayed.release();
    }
    await page.waitForURL(local + '/login?changed=1');
    check((await sessionStatus(page)) === 401);
  });
});

test('同一浏览器另一标签换号，延迟的昵称响应不得恢复旧身份', async () => {
  await browsers(async (page, _, step) => {
    step('跨标签换号');
    const first = sample();
    const next = sample();
    await register(page, first);
    const other = await page.context().newPage();
    other.setDefaultTimeout(8000);
    await other.goto(local + '/me');
    await visible(other, '@' + first.username);
    const delayed = await holdWrite(page, 'me', 'PATCH');
    await button(page, '修改昵称').click();
    await by(page, 'nickname').fill('旧身份');
    await button(page, '保存昵称').click();
    check((await delayed.captured) === 200);
    try {
      await button(other, '退出登录').click();
      await other.waitForURL(local + '/');
      await register(other, next);
      await page.waitForFunction(
        () => !document.querySelector('.identity-name'),
      );
    } finally {
      delayed.release();
    }
    step('迟到回包不得覆盖新身份');
    await visible(page, '@' + next.username);
    check(!(await page.locator('body').innerText()).includes(first.username));
    check((await sessionStatus(page)) === 200);
  });
});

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
      // 显式创建上下文，既隔离两台设备，也允许同一设备打开第二个标签页。
      const context = await browser.newContext({
        viewport: { width, height: 840 },
        locale: 'zh-CN',
      });
      const page = await context.newPage();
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
    // 访客也能看到导航。以实际回跳地址和可报名状态确认登录成功。
    await b.waitForURL(local + '/activities/campus-lecture?from=hall&week=2');
    await b
      .getByRole('button', { name: '报名', exact: true })
      .and(b.locator(':enabled'))
      .waitFor();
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
