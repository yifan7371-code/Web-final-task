import { afterEach, expect, test, vi } from 'vitest';
import { device, local, sample } from '../../scripts/account-checks.mjs';

// 仅替换内存里的 fetch。检查目标是“预期 201 却收到 503”的分支，不能等状态匹配后才验安全性。
const refusal = {
  ok: false,
  code: 'ACCOUNT_UNAVAILABLE',
  error: '暂时无法处理账号请求，请稍后重试。',
};

afterEach(() => vi.restoreAllMocks());

async function unexpected(body = refusal, extra = {}) {
  const result = Response.json(body, {
    status: 503,
    headers: { 'Cache-Control': 'private, no-store', ...extra },
  });
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(result);
  return device(local)('POST', 'users', 201, sample()).then(
    () => 'unexpected-success',
    (error) => error.message,
  );
}

test('未预期的 503 先拒绝会话签发，再检查预期状态', async () => {
  const issue = await unexpected(refusal, { 'Set-Cookie': 'invalid' });
  expect(issue === '检查未通过').toBe(true);
});

test('未预期的 503 先拒绝可缓存响应', async () => {
  const issue = await unexpected(refusal, { 'Cache-Control': 'public' });
  expect(issue === '检查未通过').toBe(true);
});

test('未预期的 503 先拒绝多余字段和非统一错误', async () => {
  for (const body of [
    { ...refusal, detail: true },
    { ...refusal, code: 'OTHER' },
    { ...refusal, error: 'other' },
  ]) {
    expect((await unexpected(body)) === '检查未通过').toBe(true);
  }
});

test('合规的 503 最后才报告与预期的 201 不符', async () => {
  expect((await unexpected()) === 'POST users HTTP 503').toBe(true);
});
