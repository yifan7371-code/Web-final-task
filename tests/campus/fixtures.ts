import type { Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { expect } from '../e2e/browser';

export const baseURL = 'http://127.0.0.1:8798';
export const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true });
export const link = (page: Page, name: string) =>
  page.getByRole('link', { name, exact: true });
export const field = (page: Page, name: string) =>
  page.locator('[name="' + name + '"]');
export const unique = () => randomUUID().slice(0, 8);
export async function register(page: Page, nickname: string, next = '/me') {
  const pw = randomUUID();
  await page.goto(baseURL + '/register?next=' + encodeURIComponent(next));
  await field(page, 'username').fill('u' + unique());
  await field(page, 'nickname').fill(nickname);
  await field(page, 'registerPassword').fill(pw);
  await field(page, 'confirmPassword').fill(pw);
  await button(page, '创建账号').click();
  await expect(page).toHaveURL(baseURL + next);
}
export function localInput(hours: number) {
  return new Date(Date.now() + (hours + 8) * 3600000)
    .toISOString()
    .slice(0, 16);
}
export async function activityForm(
  page: Page,
  title: string,
  check = false,
  hours = 26,
) {
  await page.goto(baseURL + '/organizer/new');
  await field(page, 'title').fill(title);
  await field(page, 'location').fill('东区篮球场 2 号场');
  await field(page, 'description').fill('在球场入口集合，请带饮用水。');
  await field(page, 'startTime').fill(localInput(hours));
  await field(page, 'endTime').fill(localInput(hours + 1));
  await expect(page.locator('input[value="false"]')).toBeChecked();
  if (check) await page.locator('input[value="true"]').check();
}
export async function finish(page: Page) {
  await button(page, '确认发布').click();
  await expect(page.getByRole('heading', { name: '活动已发布' })).toBeVisible();
  const url = await page.getByLabel('公开活动链接').inputValue();
  expect(url).toMatch(
    /^http:\/\/127\.0\.0\.1:8798\/activities\/[a-zA-Z0-9_-]+$/,
  );
  return url;
}
export async function shot(page: Page, name: string, fullPage = false) {
  const out = process.env.CAMPUS_EVIDENCE;
  if (!out) return;
  await mkdir(out, { recursive: true });
  await page.screenshot({ path: out + '/' + name + '.png', fullPage });
}

export async function samplePicture(page: Page) {
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 960;
    c.height = 500;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#f9db9f';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#11645c';
    ctx.fillRect(20, 20, 920, 460);
    ctx.strokeStyle = '#fffcde';
    ctx.lineWidth = 7;
    ctx.strokeRect(44, 44, 872, 412);
    ctx.beginPath();
    ctx.moveTo(480, 44);
    ctx.lineTo(480, 456);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(480, 250, 102, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(669, 180, 75, 0, Math.PI * 2);
    ctx.fillStyle = '#f58e43';
    ctx.fill();
    return c.toDataURL('image/png').split(',')[1];
  });
  return {
    name: 'court.png',
    mimeType: 'image/png',
    buffer: Buffer.from(png, 'base64'),
  };
}
