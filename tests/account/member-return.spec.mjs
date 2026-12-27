import { test, expect } from '@playwright/test';
import { local, sample } from '../../scripts/account-checks.mjs';
import {
  changed,
  calendar,
  inbox,
  button,
  link,
  login,
} from '../creation/member-fixture.mjs';

const fill = (page, name, value) =>
  page.locator('input[name=' + name + ']').fill(value);
async function enter(page, url, existing) {
  const user = existing ?? sample();
  await page.goto(url);
  await page.waitForURL(/login\?next=/);
  if (!existing) await link(page, '注册账号').click();
  await fill(page, 'username', user.username);
  if (existing) await fill(page, 'password', user.password);
  else {
    await fill(page, 'nickname', '夏日同学');
    await fill(page, 'registerPassword', user.password);
    await fill(page, 'confirmPassword', user.password);
  }
  await button(page, existing ? '登录' : '创建账号').click();
  await expect(page).toHaveURL(url);
}
async function afterPasswordChange(page, user) {
  await link(page, '个人中心').click();
  await button(page, '修改密码').click();
  const next = sample().password;
  await fill(page, 'currentPassword', user.password);
  await fill(page, 'newPassword', next);
  await fill(page, 'confirmPassword', next);
  await button(page, '确认修改密码').click();
  await expect(page).toHaveURL(local + '/login?changed=1');
  await page.goBack();
  await expect(page).toHaveURL(/login\?next=/);
  await expect(
    page.locator('.week-event,.notice-item,.member-badge,.identity-name'),
  ).toHaveCount(0);
}
test('R2-04/11/12 通知与指定周分别登录、注册回跳，修改密码后跨会话与历史隔离', async ({
  browser,
  page,
  context,
}) => {
  const { start, user } = await changed(context);
  const other = await browser.newContext();
  try {
    await login(other, user);
    const tab = await other.newPage();
    await tab.goto(inbox);
    await expect(tab.locator('.member-badge')).toHaveText('2');
    const week = calendar + '?week=' + start;
    for (const url of [inbox, week]) {
      await context.clearCookies();
      await enter(page, url, user);
      await expect(page.locator('.member-badge')).toHaveText('2');
      await expect(
        page.locator(url === inbox ? '.notice-item' : '.week-event'),
      ).toHaveCount(url === inbox ? 2 : 1);
    }
    await afterPasswordChange(page, user);
    const stale = tab.waitForResponse(
      (r) => r.url() === local + '/api/session' && r.status() === 401,
    );
    await tab.reload();
    await stale;
    await expect(tab).toHaveURL(/login\?next=/);
    await expect(tab.locator('.member-badge,.notice-item')).toHaveCount(0);
    for (const url of [inbox, week]) {
      await context.clearCookies();
      await enter(page, url);
      await expect(
        page.getByText(url === inbox ? '暂时没有通知' : '这周还没有活动'),
      ).toBeVisible();
      await expect(
        page.locator('.member-badge,.notice-item,.week-event'),
      ).toHaveCount(0);
    }
  } finally {
    await other.close();
  }
});
