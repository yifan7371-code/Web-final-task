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

// 逐字素寻找可见主体。韩文填充符属于字母，盲文空格属于符号，
// 仅排除控制、标记和分隔类别仍会漏过它们。保留重音、肤色和表情连接符。
const visible = /[^\p{C}\p{M}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/u;
const original = /[^\p{C}\p{M}\p{Z}]/u;

function parseNickname(value: unknown, base: RegExp) {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  if (!text || /[\p{Cc}\p{Cs}\p{Bidi_Control}\u200b\ufeff]/u.test(text))
    return '';
  let count = 0;
  for (const { segment } of characters.segment(text)) {
    if (++count > 20 || !base.test(segment)) return '';
  }
  return text;
}

export function nicknameOf(value: unknown) {
  return parseNickname(value, visible);
}

// 历史昵称有可见部分时保留原文。纯空白的占位提示只在界面渲染。
export function displayedNickname(nickname: string) {
  return visible.test(nickname) ? nickname : '';
}

function isStoredNickname(value: unknown) {
  // 旧版已将首尾空白去除，只有原来确实可保存的非空值能通过读取校验。
  return Boolean(value) && parseNickname(value, original) === value;
}

export function validPassword(value: unknown): value is string {
  if (typeof value !== 'string' || /[\p{Cs}\r\n]/u.test(value)) return false;
  const length = [...value].length;
  return length >= 15 && length <= 64;
}

export const rules = {
  username: '用户名需为 4～20 位英文字母、数字或下划线。',
  nickname: '昵称需为 1～20 个可见字符，请去掉空白或不可见字符。',
  password: '密码需为 15～64 个字符，可以包含空格。',
  confirmPassword: '两次输入的密码不一致。',
};

export function isAccount(value: unknown): value is Account {
  return (
    isObject(value) &&
    typeof value.id === 'string' &&
    value.id.trim().length > 0 &&
    Boolean(value.username) &&
    value.username === usernameOf(value.username) &&
    isStoredNickname(value.nickname)
  );
}

// 只有登录和恢复会话需要读取旧昵称。注册及改名回包必须符合新写入规则。
export function isWrittenAccount(value: unknown): value is Account {
  return isAccount(value) && Boolean(nicknameOf(value.nickname));
}
