import { isObject } from './publicActivity';

export interface Account {
  id: string;
  username: string;
  nickname: string;
}

export function usernameOf(value: unknown) {
  if (typeof value !== 'string') return '';
  const name = value.trim();
  return /^[a-zA-Z0-9_]{4,20}$/.test(name) ? name.toLowerCase() : '';
}

const characters = new Intl.Segmenter('zh', { granularity: 'grapheme' });

export function nicknameOf(value: unknown) {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  if (!text || /[\p{Cc}\p{Cs}\p{Bidi_Control}\u200b\ufeff]/u.test(text))
    return '';
  const parts = [...characters.segment(text)];
  if (
    parts.length > 20 ||
    parts.some(({ segment }) => !/[^\p{C}\p{M}\p{Z}]/u.test(segment))
  )
    return '';
  return text;
}

export function validPassword(value: unknown): value is string {
  if (typeof value !== 'string' || /[\p{Cs}\r\n]/u.test(value)) return false;
  const length = [...value].length;
  return length >= 15 && length <= 64;
}

export const rules = {
  username: '用户名需为 4～20 位英文字母、数字或下划线。',
  nickname: '昵称需为 1～20 个可见字符。',
  password: '密码需为 15～64 个字符，可以包含空格。',
  confirmPassword: '两次输入的密码不一致。',
};

export function isAccount(value: unknown): value is Account {
  return (
    isObject(value) &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    Boolean(usernameOf(value.username)) &&
    Boolean(nicknameOf(value.nickname))
  );
}
