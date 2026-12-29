import type { Page } from '@playwright/test';
import { expect, test } from '../e2e/browser';
import {
  activityForm,
  baseURL,
  button,
  finish,
  register,
  unique,
} from './fixtures';

const question = '请问从哪个入口集合？';
const otherQuestion = '需要自带篮球吗？';
const thread = (page: Page, text = question) =>
  page.locator('.activity-comments li').filter({
    has: page.getByText(text, { exact: true }),
  });
const replies = (page: Page) => thread(page).locator('.comment-replies > li');

async function post(page: Page, text: string) {
  await page.getByRole('textbox', { name: '发表评论', exact: true }).fill(text);
  await button(page, '发表').click();
  await expect(thread(page, text)).toBeVisible();
}

async function checkWidth(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}

test('发起人按评论回复，刷新保留，支持单删回复和随原评论删除', async ({
  page,
  browser,
}) => {
  await register(page, '球场负责人');
  await activityForm(page, '评论回复 ' + unique());
  const url = await finish(page);
  await page.goto(url);
  await expect(page.locator('.activity-comments')).toContainText('暂无评论');
  const member = await browser.newPage({
    baseURL,
    viewport: { width: 375, height: 812 },
  });
  try {
    await register(member, '参加活动的同学');
    await member.goto(url);
    await post(member, question);
    await post(member, otherQuestion);
    await expect(button(member, '回复')).toHaveCount(0);

    await button(page, '刷新评论').click();
    await expect(thread(page, otherQuestion)).toBeVisible();
    const open = thread(page).getByRole('button', { name: /^回复/ });
    const form = thread(page).locator('.comment-reply-form');
    const draft = form.locator('textarea');
    const send = form.getByRole('button', { name: '发送回复' });
    await open.click();
    await draft.fill('还没确认的集合点');
    await form.getByRole('button', { name: /^取消/ }).click();
    await expect(form).toBeHidden();
    await expect(replies(page)).toHaveCount(0);

    await page.setViewportSize({ width: 375, height: 812 });
    await open.click();
    await draft.fill('   ');
    await expect(send).toBeDisabled();
    await draft.fill('字'.repeat(301));
    await expect(send).toBeDisabled();
    const answer = 'A'.repeat(299) + '🌱';
    await draft.fill(answer);
    await expect(send).toBeEnabled();
    await checkWidth(page);
    await send.click();
    await expect(replies(page)).toHaveCount(1);
    await expect(replies(page)).toContainText(answer);
    await expect(
      replies(page).getByRole('button', { name: /^回复/ }),
    ).toHaveCount(0);
    await expect(
      thread(page, otherQuestion).locator('.comment-replies > li'),
    ).toHaveCount(0);
    await checkWidth(page);

    await member.reload();
    await expect(replies(member)).toContainText(answer);
    await expect(replies(member)).toContainText('球场负责人');
    await expect(replies(member)).toContainText('发起人');
    await expect(
      member
        .locator('.activity-comments')
        .getByRole('button', { name: /^回复/ }),
    ).toHaveCount(0);
    await expect(
      replies(member).getByRole('button', { name: /删除/ }),
    ).toHaveCount(0);
    await checkWidth(member);

    await page.reload();
    await expect(replies(page)).toContainText(answer);
    await button(page, '删除回复').click();
    await button(page, '确认删除').click();
    await expect(replies(page)).toHaveCount(0);
    await expect(thread(page)).toBeVisible();
    await open.click();
    await draft.fill('从东区球场南门进入。');
    await send.click();
    await expect(replies(page)).toContainText('从东区球场南门进入。');
    await button(member, '刷新评论').click();
    await expect(replies(member)).toHaveCount(1);
    await expect(replies(member)).toContainText('从东区球场南门进入。');
    await thread(member).getByRole('button', { name: '删除评论' }).click();
    await button(member, '确认删除').click();
    await expect(thread(member)).toHaveCount(0);
    await page.reload();
    await expect(thread(page, otherQuestion)).toBeVisible();
    await expect(thread(page)).toHaveCount(0);
    await expect(page.locator('.activity-comments li')).toHaveCount(1);
  } finally {
    await member.close();
  }
});
