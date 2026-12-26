import * as runtime from 'node:crypto';
import type { MarkStage } from './authDiagnostics';

const utf8 = new TextEncoder();
const legacy = 'v1:pbkdf2-sha256:600000';
const settings = { N: 16384, r: 8, p: 5, maxmem: 32 * 1024 * 1024 } as const;
const current = [
  'v2',
  'scrypt',
  settings.N,
  settings.r,
  settings.p,
  settings.maxmem,
].join(':');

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

function bytes(hexadecimal: string) {
  return Uint8Array.from(hexadecimal.match(/../g)!, (pair) =>
    Number.parseInt(pair, 16),
  );
}

// 只调用运行时原生异步实现。参数由服务端固定，记录中的任何数字都不能调高成本或降低强度。
async function deriveCurrent(
  password: string,
  salt: string,
  stage: 'scrypt_derive' | 'scrypt_verify_derive',
  mark?: MarkStage,
) {
  mark?.(stage);
  if (typeof runtime.scrypt !== 'function')
    throw new Error('scrypt_unavailable');
  return new Promise<Uint8Array>((resolve, reject) => {
    runtime.scrypt(
      utf8.encode(password),
      bytes(salt),
      32,
      settings,
      (error, key) => {
        if (error) return reject(error);
        if (key?.length !== 32)
          return reject(new Error('scrypt_operation_failed'));
        resolve(key);
      },
    );
  });
}

// v1 必须沿用旧版十六进制盐的 UTF-8 字节。运行时拒绝时向上传递，不能换算法重试。
async function deriveLegacy(password: string, salt: string, mark?: MarkStage) {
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
      iterations: 600000,
      salt: utf8.encode(salt),
    },
    key,
    256,
  );
  return new Uint8Array(output);
}

export async function passwordRecord(password: string, mark?: MarkStage) {
  mark?.('password_salt');
  const salt = randomHex(16);
  const result = await deriveCurrent(password, salt, 'scrypt_derive', mark);
  return [current, salt, hex(result)].join(':');
}

function parseRecord(record: string) {
  // 只接受已发行的两种完整格式。损坏记录和未知版本不能进入任何计算路径。
  const parts = record.split(':');
  const expected = parts.pop() ?? '';
  const salt = parts.pop() ?? '';
  const scheme = parts.join(':');
  if (
    (scheme !== legacy && scheme !== current) ||
    !/^[0-9a-f]{32}$/.test(salt) ||
    !/^[0-9a-f]{64}$/.test(expected)
  )
    throw new Error('invalid_password_record');
  return { scheme, salt, expected };
}

export async function matchesPassword(
  password: string,
  record?: string,
  mark?: MarkStage,
) {
  mark?.('password_select');
  // 未注册用户也走一次完整的 v2 派生和定时安全比较，但永远不能通过认证。
  const { scheme, salt, expected } =
    record === undefined
      ? { scheme: current, salt: randomHex(16), expected: '0'.repeat(64) }
      : parseRecord(record);
  const result =
    scheme === legacy
      ? await deriveLegacy(password, salt, mark)
      : await deriveCurrent(password, salt, 'scrypt_verify_derive', mark);
  mark?.('password_verify');
  return (
    runtime.timingSafeEqual(result, bytes(expected)) && record !== undefined
  );
}
