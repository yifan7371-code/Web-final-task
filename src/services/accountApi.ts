import { parseSchedule } from '@/domain/participantWeek';
import { isAccount, isWrittenAccount } from '@/types/account';
import { requestJson } from './httpApi';

const noData = (value: unknown): value is null => value === null;

function json(method: string, data: object) {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  };
}

export const accountApi = {
  session: (signal: AbortSignal) =>
    requestJson('/api/session', isAccount, { signal }),
  register: (username: string, nickname: string, password: string) =>
    requestJson(
      '/api/users',
      isWrittenAccount,
      json('POST', { username, nickname, password }),
    ),
  login: (username: string, password: string) =>
    requestJson(
      '/api/session',
      isAccount,
      json('POST', { username, password }),
    ),
  logout: () => requestJson('/api/session', noData, json('DELETE', {})),
  rename: (nickname: string) =>
    requestJson('/api/me', isWrittenAccount, json('PATCH', { nickname })),
  changePassword: (currentPassword: string, newPassword: string) =>
    requestJson(
      '/api/me/password',
      noData,
      json('PUT', { currentPassword, newPassword }),
    ),
};

export function safeDestination(next: string | null) {
  if (!next || next.length > 2048 || /[\\#\u0000-\u001f]/u.test(next))
    return '/me';
  if (/^\/tickets\/[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(next)) return next;
  if (
    /^\/organizer(?:\/[a-zA-Z0-9][a-zA-Z0-9_-]*(?:\/(?:edit|checkin))?)?$/.test(
      next,
    )
  )
    return next;
  const [path] = next.split('?');
  if (path === '/schedule')
    return parseSchedule(next.slice(path.length)).type === 'invalid'
      ? '/me'
      : next;
  if (!/^(?:\/|\/me|\/activities\/[a-zA-Z0-9][a-zA-Z0-9_-]*)$/.test(path))
    return '/me';
  return next;
}
