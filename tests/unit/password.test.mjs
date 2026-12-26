import * as native from 'node:crypto';
import { afterEach, expect, test, vi } from 'vitest';
import {
  matchesPassword,
  passwordRecord,
} from '../../functions/_shared/password';
import { validPassword } from '../../src/types/account';
import { legacyFixture } from '../account/legacy-fixture.mjs';
import { sample } from '../../scripts/account-checks.mjs';

vi.mock('node:crypto', { spy: true });
afterEach(() => vi.clearAllMocks());

test('v2 独立随机盐、固定参数，原生校验区分空格和 Unicode', async () => {
  const value = ' ' + sample().password.trim() + ' 书📚 ';
  const [one, two] = [await passwordRecord(value), await passwordRecord(value)];
  const shape = /^v2:scrypt:16384:8:5:33554432:[0-9a-f]{32}:[0-9a-f]{64}$/;
  expect(shape.test(one) && shape.test(two)).toBe(true);
  expect(one.split(':')[6] !== two.split(':')[6]).toBe(true);
  expect(await matchesPassword(value, one)).toBe(true);
  expect(await matchesPassword(value.trimStart(), one)).toBe(false);
  expect(await matchesPassword(value.trimEnd(), one)).toBe(false);
  expect(await matchesPassword(value.replace('书', '树'), one)).toBe(false);
  expect(native.scrypt.mock.calls.length).toBe(6);
  expect(native.timingSafeEqual.mock.calls.length).toBe(4);
});

test('按码点校验上下界并保留多字节字符', async () => {
  for (const size of [14, 15, 64, 65]) {
    const value =
      '📚' + sample().password.slice(0, 10) + '字'.repeat(size - 11);
    const valid = size === 15 || size === 64;
    expect(validPassword(value)).toBe(valid);
    if (valid)
      expect(await matchesPassword(value, await passwordRecord(value))).toBe(
        true,
      );
  }
});

test('未知用户照常调用一次新版派生和安全比较且不允许登录', async () => {
  expect(await matchesPassword(sample().password)).toBe(false);
  expect(native.scrypt.mock.calls.length).toBe(1);
  expect(native.timingSafeEqual.mock.calls.length).toBe(1);
});

test('旧记录按原参数验证，不混用新算法', async () => {
  const { password } = sample();
  const old = legacyFixture(password);
  expect(await matchesPassword(password, old)).toBe(true);
  expect(await matchesPassword(password.trim(), old)).toBe(false);
  expect(native.scrypt.mock.calls.length).toBe(0);
  expect(native.timingSafeEqual.mock.calls.length).toBe(2);
});

test('未知算法、篡改参数、非十六进制和额外字段均在派生前被拒绝', async () => {
  const { password } = sample();
  const record = await passwordRecord(password);
  const old = legacyFixture(password);
  vi.clearAllMocks();
  const derive = vi.spyOn(crypto.subtle, 'deriveBits');
  try {
    for (const invalid of [
      '',
      record.slice(1),
      record.replace('16384', '1073741824'),
      record.replace(':8:5:', ':8:1:'),
      record.replace('33554432', '999999999'),
      record.slice(0, -1),
      record + ':0',
      record.slice(0, -1) + 'z',
      old.replace('600000', '1'),
      old.replace('600000', '999999999'),
      old + ':0',
    ]) {
      // 仅断言拒绝结果，避免测试框架把记录当作参数展示。
      const rejected = await matchesPassword(password, invalid).then(
        () => false,
        () => true,
      );
      expect(rejected).toBe(true);
    }
    expect(native.scrypt.mock.calls.length + derive.mock.calls.length).toBe(0);
  } finally {
    derive.mockRestore();
  }
});
