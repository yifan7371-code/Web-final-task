import { afterEach, expect, test, vi } from 'vitest';
import { member } from '../../scripts/creation-checks.mjs';
import { testOrigin } from '../../scripts/account-checks.mjs';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('授权入口拒绝正式站、外部子域、路径及非 HTTPS', () => {
  const site = 'campus-hub-yf7371-test.pages.dev';
  expect(testOrigin('https://' + site)).toBe(true);
  expect(testOrigin('https://0123abcd.' + site)).toBe(true);
  for (const url of [
    'https://campus-hub-yf7371.pages.dev',
    'http://' + site,
    'https://' + site + '/api',
    'https://' + site + '.example.invalid',
    'https://other.' + site,
  ])
    expect(testOrigin(url)).toBe(false);
});

test('内存替身核对 A3 观测标签，不发送请求或打印虚构资料', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const observations = [];
  vi.stubGlobal('fetch', async (_path, options) => {
    observations.push([options.headers['X-Campus-Check'], options.redirect]);
    return Response.json(
      { ok: true, data: [] },
      {
        status: options.method === 'POST' ? 201 : 200,
        headers: { 'Cache-Control': 'private, no-store' },
      },
    );
  });
  const send = await member(
    'https://0123abcd.campus-hub-yf7371-test.pages.dev',
  );
  await send('GET', 'activities/requests/hidden-key', 200);
  expect(observations).toEqual([
    ['review-a3', 'error'],
    ['review-a3', 'error'],
  ]);
  expect(JSON.stringify(log.mock.calls).includes('hidden-key')).toBe(false);
});
