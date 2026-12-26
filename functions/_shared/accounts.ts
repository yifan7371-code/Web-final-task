import {
  nicknameOf,
  usernameOf,
  validPassword,
  rules,
  type Account,
} from '../../src/types/account';
import {
  AuthError,
  authJson,
  invalid,
  readFields,
  unauthorized,
} from './authHttp';
import {
  authNow,
  limit,
  newSession,
  requireSession,
  sessionCookie,
} from './sessions';
import { matchesPassword, passwordRecord } from './password';
import {
  reportSignupFailure,
  type MarkStage,
  type SignupStage,
} from './signupDiagnostics';

type Credentials = { password_record: string; auth_version: number };
type Handler = (
  db: D1Database,
  request: Request,
  mark: MarkStage,
) => Promise<Response>;

function throttled(): never {
  throw new AuthError(429, 'RATE_LIMITED', '尝试次数过多，请在 5 分钟后重试。');
}

async function sourceLimit(db: D1Database, request: Request) {
  const address = request.headers.get('CF-Connecting-IP') ?? 'local';
  if (!(await limit(db, 'source:' + address, 60))) throttled();
}

function passwordOf(value: unknown, confirmation?: unknown) {
  if (!validPassword(value)) return invalid(rules.password);
  if (confirmation !== undefined && value !== confirmation)
    return invalid(rules.confirmPassword);
  return value;
}

const register: Handler = async (db, request, mark) => {
  // 验证与限速先于密码计算。阶段只标明执行位置，不携带任何用户输入。
  mark('input');
  const input = await readFields(request, [
    'username',
    'nickname',
    'password',
    'confirmPassword',
  ]);
  const username = usernameOf(input.username);
  if (!username) invalid(rules.username);
  const nickname = nicknameOf(input.nickname);
  if (!nickname) invalid(rules.nickname);
  const password = passwordOf(input.password, input.confirmPassword);
  mark('binding');
  if (!db || typeof db.prepare !== 'function' || typeof db.batch !== 'function')
    throw new Error();
  mark('source_limit');
  await sourceLimit(db, request);
  mark('user_id');
  const id = crypto.randomUUID();
  const record = await passwordRecord(password, mark);
  mark('session_prepare');
  const session = await newSession(db, request, id, 1);
  // 先构造响应再提交事务。响应编码失败时不写用户，只有批量提交成功才会发出 Cookie。
  mark('response_prepare');
  const response = authJson({ id, username, nickname }, session.cookie, 201);
  mark('user_prepare');
  const createdAt = authNow();
  const insertUser = db
    .prepare(
      `INSERT INTO users (id, username, nickname, password_record, created_at)
      VALUES (?,?,?,?,?) ON CONFLICT(username) DO NOTHING`,
    )
    .bind(id, username, nickname, record, createdAt);
  // D1 批处理中任一句抛错都会回滚。额外处理触发器静默忽略会话写入的情况，
  // 只清理本次生成的编号、时间和口令记录完全匹配且没有会话的新行。
  const guard = db
    .prepare(
      `DELETE FROM users WHERE id=? AND created_at=? AND password_record=?
      AND NOT EXISTS (SELECT 1 FROM sessions WHERE user_id=users.id)`,
    )
    .bind(id, createdAt, record);
  mark('account_batch');
  const [created, signedIn, undone] = await db.batch([
    insertUser,
    session.insert,
    guard,
  ]);
  mark('batch_result');
  if (!created.meta.changes)
    throw new AuthError(409, 'USERNAME_TAKEN', '用户名已被使用，请换一个。');
  if (!signedIn.meta.changes || undone.meta.changes)
    throw new Error('session_write_failed');
  return response;
};

async function verify(
  db: D1Database,
  key: string,
  value: string,
  record?: string,
) {
  const slot = await limit(db, key, 5);
  if (!slot) throttled();
  if (!(await matchesPassword(value, record)))
    throw new AuthError(401, 'INVALID_CREDENTIALS', '用户名或密码不正确。');
  await db
    .prepare('DELETE FROM auth_limits WHERE bucket=? AND until_ms=?')
    .bind(slot.bucket, slot.until)
    .run();
}

const login: Handler = async (db, request) => {
  const input = await readFields(request, ['username', 'password']);
  const username = usernameOf(input.username);
  if (!username) invalid(rules.username);
  const password = passwordOf(input.password);
  await sourceLimit(db, request);
  const row = await db
    .prepare(
      'SELECT id, username, nickname, password_record, auth_version FROM users WHERE username=?',
    )
    .bind(username)
    .first<Account & Credentials>();
  await verify(db, 'login:' + username, password, row?.password_record);
  if (!row) unauthorized();
  const { id, nickname } = row;
  const session = await newSession(db, request, id, row.auth_version);
  const now = authNow();
  const [result] = await db.batch([
    session.insert,
    db
      .prepare(
        'DELETE FROM sessions WHERE token_digest IN (SELECT token_digest FROM sessions WHERE expires_at <= ? LIMIT 50)',
      )
      .bind(now),
    db
      .prepare(
        'DELETE FROM auth_limits WHERE bucket IN (SELECT bucket FROM auth_limits WHERE until_ms <= ? LIMIT 50)',
      )
      .bind(now),
  ]);
  if (!result.meta.changes) unauthorized();
  return authJson({ id, username, nickname }, session.cookie);
};

const logout: Handler = async (db, request) => {
  await readFields(request, []);
  const { hash } = await requireSession(db, request);
  await db
    .prepare('DELETE FROM sessions WHERE token_digest=?')
    .bind(hash)
    .run();
  return authJson(null, sessionCookie(request));
};

// 即使最初的会话校验成功，写入时也要再次确认它仍属于本人且没有过期。
const active =
  'EXISTS (SELECT 1 FROM sessions WHERE token_digest=? AND user_id=users.id AND expires_at>?)';

const rename: Handler = async (db, request) => {
  const input = await readFields(request, ['nickname']);
  const { hash, account } = await requireSession(db, request);
  const nickname = nicknameOf(input.nickname);
  if (!nickname) invalid(rules.nickname);
  const result = await db
    .prepare('UPDATE users SET nickname=? WHERE id=? AND ' + active)
    .bind(nickname, account.id, hash, authNow())
    .run();
  if (!result.meta.changes) unauthorized();
  return authJson({ ...account, nickname });
};

const changePassword: Handler = async (db, request) => {
  const input = await readFields(request, [
    'currentPassword',
    'newPassword',
    'confirmPassword',
  ]);
  const { hash, account } = await requireSession(db, request);
  const previous = passwordOf(input.currentPassword);
  const password = passwordOf(input.newPassword, input.confirmPassword);
  if (previous === password) invalid('新密码不能与当前密码相同。');
  const row = await db
    .prepare('SELECT password_record, auth_version FROM users WHERE id=?')
    .bind(account.id)
    .first<Credentials>();
  if (!row) unauthorized();
  await verify(db, 'password:' + account.id, previous, row.password_record);
  const record = await passwordRecord(password);
  const result = await db
    .prepare(
      `UPDATE users SET password_record=?,auth_version=auth_version+1
    WHERE id=? AND auth_version=? AND ` + active,
    )
    .bind(record, account.id, row.auth_version, hash, authNow())
    .run();
  if (!result.meta.changes) unauthorized();
  return authJson(null, sessionCookie(request));
};

const routes = new Map<string, Handler>([
  ['POST /api/users', register],
  ['POST /api/session', login],
  [
    'GET /api/session',
    async (db, request) =>
      authJson((await requireSession(db, request)).account),
  ],
  ['DELETE /api/session', logout],
  ['PATCH /api/me', rename],
  ['PUT /api/me/password', changePassword],
]);

export async function accountRoute(
  db: D1Database,
  request: Request,
  path: string,
  diagnostics?: string,
) {
  const action = routes.get(request.method + ' ' + path);
  if (!action) return null;
  let stage: SignupStage = 'input';
  try {
    return await action(db, request, (value) => {
      stage = value;
    });
  } catch (error) {
    // 预期的输入错误与身份校验失败走原返回契约。意外失败不向客户端暴露内部原因。
    const headers = new Headers({
      'Cache-Control': 'private, no-store',
      Vary: 'Cookie',
    });
    if (!(error instanceof AuthError) && action === register) {
      const reference = reportSignupFailure(request, diagnostics, stage, error);
      if (reference) headers.set('X-Campus-Reference', reference);
    }
    const failure =
      error instanceof AuthError
        ? error
        : new AuthError(
            503,
            'ACCOUNT_UNAVAILABLE',
            '暂时无法处理账号请求，请稍后重试。',
          );
    return Response.json(
      { ok: false, code: failure.code, error: failure.message },
      {
        status: failure.status,
        headers,
      },
    );
  }
}
