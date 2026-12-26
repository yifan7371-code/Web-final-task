import type { MarkStage } from './signupDiagnostics';

const utf8 = new TextEncoder();
// 参数不随运行时或诊断开关降低。平台拒绝派生时必须中止本次注册。
const rounds = 600000;
const scheme = 'v1:pbkdf2-sha256:' + rounds;

export function randomHex(size: number) {
  return hex(crypto.getRandomValues(new Uint8Array(size)));
}

function hex(bytes: Uint8Array) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function digest(value: string) {
  return hex(
    new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(value))),
  );
}

async function derive(password: string, salt: string, mark?: MarkStage) {
  mark?.('password_import');
  const key = await crypto.subtle.importKey(
    'raw',
    utf8.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  mark?.('password_derive');
  const output = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      iterations: rounds,
      salt: utf8.encode(salt),
    },
    key,
    256,
  );
  return hex(new Uint8Array(output));
}

export async function passwordRecord(password: string, mark?: MarkStage) {
  mark?.('password_salt');
  const salt = randomHex(16);
  return [scheme, salt, await derive(password, salt, mark)].join(':');
}

export async function matchesPassword(password: string, record?: string) {
  // 不存在的用户名同样做一次完整校验。只接受已知版本与参数。
  const parts = record?.split(':') ?? [];
  const salt = parts[3] ?? randomHex(16);
  const expected = parts[4] ?? randomHex(32);
  const calculated = await derive(password, salt);
  return (
    crypto.subtle.timingSafeEqual(
      utf8.encode(calculated),
      utf8.encode(expected),
    ) && parts.slice(0, 3).join(':') === scheme
  );
}
