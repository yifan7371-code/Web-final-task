import type { Account } from '../../src/types/account';
import { digest, randomHex } from './password';
import { unauthorized } from './authHttp';

// 认证不使用可偏移的活动时钟。
export const authNow = () => Date.now();
const seconds = 7 * 86400;

function nameFor(request: Request) {
  return new URL(request.url).protocol === 'https:'
    ? '__Host-campus_sid'
    : 'local_campus_sid';
}

export function sessionCookie(request: Request, token = '') {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${nameFor(request)}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${token ? seconds : 0}${secure}`;
}

function fingerprint(request: Request, token: string) {
  return digest(new URL(request.url).origin + ':' + token);
}

export async function newSession(
  db: D1Database,
  request: Request,
  id: string,
  version: number,
) {
  const token = randomHex(32);
  const hash = await fingerprint(request, token);
  const expires = authNow() + seconds * 1000;
  // 登录校验和发会话之间若发生改密，旧版本不能再插入会话。
  const insert = db
    .prepare(
      `INSERT INTO sessions(token_digest, user_id, auth_version, expires_at)
    SELECT ?, id, auth_version, ? FROM users WHERE id = ? AND auth_version = ?`,
    )
    .bind(hash, expires, id, version);
  return { insert, cookie: sessionCookie(request, token) };
}

async function sessionHash(request: Request) {
  const prefix = nameFor(request) + '=';
  const token = request.headers
    .get('Cookie')
    ?.split(';')
    .map((v) => v.trim())
    .find((v) => v.startsWith(prefix))
    ?.slice(prefix.length);
  return token && /^[0-9a-f]{64}$/.test(token)
    ? fingerprint(request, token)
    : null;
}

export async function currentSession(db: D1Database, request: Request) {
  const hash = await sessionHash(request);
  if (!hash) return null;
  // 身份来自匹配的会话与用户版本。忽略客户端自报的用户编号和业务时间。
  const account = await db
    .prepare(
      `SELECT u.id, u.username, u.nickname FROM sessions s JOIN users u
    ON u.id = s.user_id AND u.auth_version = s.auth_version
    WHERE token_digest = ? AND expires_at > ?`,
    )
    .bind(hash, authNow())
    .first<Account>();
  return account ? { account, hash } : null;
}

export async function requireSession(db: D1Database, request: Request) {
  return (await currentSession(db, request)) ?? unauthorized();
}

export async function limit(db: D1Database, key: string, maximum: number) {
  const now = authNow();
  const bucket = await digest(key);
  // 先原子预占一次尝试，避免并行请求同时越过上限。
  const attempt = await db
    .prepare(
      `INSERT INTO auth_limits VALUES (?,1,?)
    ON CONFLICT(bucket) DO UPDATE SET
    hits=CASE WHEN until_ms<=? THEN 1 ELSE hits+1 END,
    until_ms=CASE WHEN until_ms<=? THEN excluded.until_ms ELSE until_ms END
    WHERE until_ms<=? OR hits < ? RETURNING until_ms`,
    )
    .bind(bucket, now + 300000, now, now, now, maximum)
    .first<{ until_ms: number }>();
  return attempt ? { bucket, until: attempt.until_ms } : null;
}
