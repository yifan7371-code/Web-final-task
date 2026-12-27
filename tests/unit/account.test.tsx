// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { usernameOf, nicknameOf, validPassword } from '@/types/account';
import { safeDestination, accountApi } from '@/services/accountApi';
import { AccountProvider } from '@/context/AccountContext';
import { AccessPage } from '@/pages/AccountPages';
import { ApiError } from '@/services/httpApi';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('按规范化用户名、可见昵称和完整密码校验', () => {
  expect(usernameOf('  First_User ')).toBe('first_user');
  expect(usernameOf('中文账号')).toBe('');
  expect(nicknameOf('🌻'.repeat(20))).toBeTruthy();
  expect(nicknameOf('\u200b')).toBe('');
  expect(nicknameOf('同学\u202e')).toBe('');
  const generated = crypto.randomUUID();
  expect(validPassword(generated.slice(0, 7))).toBe(false);
  expect(validPassword(' ' + generated.slice(0, 6) + ' ')).toBe(true);
  expect(validPassword(' ' + generated.slice(0, 13) + ' ')).toBe(true);
  expect(validPassword(generated.slice(0, 14))).toBe(true);
  expect(validPassword((generated + generated).slice(0, 64))).toBe(true);
  expect(validPassword((generated + generated).slice(0, 65))).toBe(false);
});

test('回跳只保留大厅、本站详情和个人中心，忽略外域和异常路径', () => {
  for (const path of [
    '/?time=2',
    '/activities/test-1?name=%E6%B4%BB&week=2',
    '/me',
  ])
    expect(safeDestination(path)).toBe(path);
  for (const path of [
    null,
    'https://example.invalid',
    '//example.invalid',
    '/\\example.invalid',
    '/activities/../other',
    '/activities/%2Fexternal',
    '/login',
    'javascript:bad',
  ])
    expect(safeDestination(path)).toBe('/me');
});

test('注册页键盘可定位到失败字段，账号提交前不显示私有内容', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(accountApi, 'session').mockRejectedValue(
    new ApiError(401, 'LOGIN_REQUIRED', '未登录'),
  );
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <MemoryRouter>
        <AccountProvider>
          <AccessPage register />
        </AccountProvider>
      </MemoryRouter>,
    ),
  );
  const form = container.querySelector('form')!;
  await act(async () => {
    form.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );
  });
  const field = container.querySelector('input')!;
  expect(document.activeElement === field).toBe(true);
  expect(field.getAttribute('aria-invalid')).toBe('true');
  expect(container.querySelectorAll('input').length).toBe(4);
  await act(async () => root.unmount());
  container.remove();
});
