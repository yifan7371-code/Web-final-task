import { isActivityId } from '../../src/domain/validators';
import { isRequestId } from '../../src/types/activityCreation';
import {
  coverDigest,
  coverPath,
  validCoverVersion,
  type CoverReceipt,
} from '../../src/types/activityCover';
import {
  AuthError,
  authJson,
  invalid,
  requireOrigin,
  unauthorized,
} from './authHttp';
import { requireSession, authNow } from './sessions';
import { readCover } from './coverImage';

type Session = Awaited<ReturnType<typeof requireSession>>;
type Upload = { id: string; key: string; expected: number; digest: string };
type Saved = {
  actor_id: string;
  target: string;
  operation: string;
  content_hash: string;
  result_rev: number;
};
type State = {
  organizer_id: string | null;
  version: number;
  active: number;
  status: string;
  start_time: number;
};

function absent(): never {
  throw new AuthError(404, 'COVER_NOT_FOUND', '未找到该版本封面，请刷新活动。');
}

async function download(db: D1Database, id: string, url: URL) {
  const version = url.searchParams.get('v');
  if (
    url.search &&
    (!version ||
      url.search !== '?v=' + version ||
      !/^[1-9]\d{0,9}$/.test(version))
  )
    invalid();
  const row = await db
    .prepare(
      'SELECT jpeg FROM activity_covers WHERE activity_id=? AND (? IS NULL OR version=?)',
    )
    .bind(id, version, version)
    .first<{ jpeg: number[] | ArrayBuffer }>();
  if (!row) absent();
  return new Response(new Uint8Array(row.jpeg), {
    headers: {
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
}

function allowed(state: State | null, actor: string) {
  if (!state)
    throw new AuthError(404, 'ACTIVITY_NOT_FOUND', '未找到这场活动。');
  if (!state.active) unauthorized();
  if (state.organizer_id !== actor)
    throw new AuthError(403, 'COVER_FORBIDDEN', '仅本场发起人可以管理封面。');
}

function stateQuery(db: D1Database, id: string, session: Session) {
  return db
    .prepare(
      `SELECT a.organizer_id,a.status,a.start_time,COALESCE(c.version,0) AS version,
    EXISTS(SELECT 1 FROM sessions s JOIN users u ON s.user_id=u.id AND s.auth_version=u.auth_version
      WHERE s.token_digest=? AND s.user_id=? AND s.expires_at>?) AS active
    FROM activities a LEFT JOIN activity_covers c ON c.activity_id=a.id WHERE a.id=?`,
    )
    .bind(session.hash, session.account.id, authNow(), id);
}

function parseVersion(request: Request) {
  const value = request.headers.get('X-Cover-Version') ?? '';
  if (
    !/^(0|[1-9]\d{0,9})$/.test(value) ||
    !validCoverVersion(Number(value) + 1)
  )
    invalid('请提供当前封面版本。');
  return Number(value);
}

function notConfirmed(): never {
  throw new AuthError(
    404,
    'REQUEST_NOT_FOUND',
    '未查到这次上传，请保留原图和上传编号。',
  );
}

function confirmed(row: Saved, u: Upload, actor: string): CoverReceipt {
  if (
    row.actor_id !== actor ||
    row.operation !== 'cover' ||
    row.target !== u.id ||
    row.content_hash !== u.digest ||
    row.result_rev !== u.expected + 1
  ) {
    throw new AuthError(
      409,
      'REQUEST_CONFLICT',
      '上传编号已用于其他内容，请核对原文件和编号。',
    );
  }
  return {
    activityId: u.id,
    uploadId: u.key,
    coverVersion: row.result_rev,
    coverUrl: coverPath(u.id, row.result_rev),
  };
}

function lookup(db: D1Database, key: string) {
  return db
    .prepare(
      'SELECT actor_id,operation,target,content_hash,result_rev FROM activity_requests WHERE request_id=?',
    )
    .bind(key);
}

async function confirm(
  db: D1Database,
  request: Request,
  session: Session,
  u: Upload,
) {
  const digest = request.headers.get('X-Cover-SHA256') ?? '';
  if (!/^[a-f0-9]{64}$/.test(digest)) invalid('需要原压缩文件的摘要。');
  const row = await lookup(db, u.key).first<Saved>();
  // 他人请求与不存在的请求采用同一提示，绝不返回其他活动或账号的回执。
  if (
    !row ||
    row.actor_id !== session.account.id ||
    row.target !== u.id ||
    row.operation !== 'cover'
  )
    notConfirmed();
  return authJson(confirmed(row, { ...u, digest }, session.account.id));
}

async function persist(
  db: D1Database,
  session: Session,
  u: Upload,
  bytes: ArrayBuffer,
  businessTime: number,
) {
  const actor = session.account.id;
  const now = authNow();
  // 解码可能耗时。写入语句再次校验会话、本人归属、当前版本与全局编号。
  // 竞争者串行通过这条条件写入，触发器在同一语句内确认文件和回执。
  const write = db
    .prepare(
      `INSERT INTO cover_commits(activity_id,version,upload_id,content_hash,jpeg,updated_at)
    SELECT a.id,?,?,?,?,? FROM activities a JOIN users u ON u.id=a.organizer_id
    JOIN sessions s ON s.user_id=u.id AND s.auth_version=u.auth_version
    LEFT JOIN activity_covers c ON c.activity_id=a.id
    WHERE a.id=? AND a.organizer_id=? AND s.token_digest=? AND s.expires_at>?
      AND a.status='open' AND a.start_time>?
      AND COALESCE(c.version,0)=? AND NOT EXISTS(SELECT 1 FROM activity_requests WHERE request_id=?)`,
    )
    .bind(
      u.expected + 1,
      u.key,
      u.digest,
      bytes,
      now,
      u.id,
      actor,
      session.hash,
      now,
      businessTime,
      u.expected,
      u.key,
    );
  const [, result, current] = await db.batch<Saved | State>([
    write,
    lookup(db, u.key),
    stateQuery(db, u.id, session),
  ]);
  const state = current.results[0] as State | undefined;
  allowed(state ?? null, actor);
  const saved = result.results[0] as Saved | undefined;
  // 先认原回执再判断冲突。即使已换过图，重放也只返回历史版本，绝不回写。
  if (saved) return authJson(confirmed(saved, u, actor));
  if (state?.status === 'cancelled')
    throw new AuthError(
      409,
      'ACTIVITY_CANCELLED',
      '活动已取消，不能修改封面。',
    );
  if (state && state.start_time <= businessTime)
    throw new AuthError(409, 'ACTIVITY_STARTED', '活动已开始，不能修改封面。');
  if (state && state.version !== u.expected)
    throw new AuthError(
      409,
      'COVER_VERSION_CONFLICT',
      '封面已更新，请刷新后再决定是否替换。',
    );
  throw new Error();
}

async function manage(
  db: D1Database,
  request: Request,
  id: string,
  clock: () => number,
  receiptId?: string,
) {
  if (!receiptId) requireOrigin(request);
  const session = await requireSession(db, request);
  if (
    new URL(request.url).search ||
    ['X-User-Id', 'X-Actor-Id', 'X-Organizer-Id', 'X-Owner-Id'].some((h) =>
      request.headers.has(h),
    )
  )
    invalid();
  allowed(await stateQuery(db, id, session).first<State>(), session.account.id);
  const key = receiptId ?? request.headers.get('X-Upload-Id');
  if (!isRequestId(key)) invalid('上传编号无效。');
  const u = { id, key, expected: parseVersion(request), digest: '' };
  if (receiptId) return confirm(db, request, session, u);
  const bytes = await readCover(request);
  return persist(
    db,
    session,
    { ...u, digest: await coverDigest(bytes) },
    bytes,
    clock(),
  );
}

export async function coverRoute(
  db: D1Database,
  request: Request,
  path: string,
  clock: () => number = Date.now,
) {
  const route =
    /^\/api\/activities\/([^/]+)\/cover(?:\/requests\/([^/]+))?$/.exec(path);
  if (!route) return null;
  const [, id, key] = route;
  try {
    if (!isActivityId(id)) absent();
    if (request.method === 'GET' && !key)
      return await download(db, id, new URL(request.url));
    if (request.method !== (key ? 'GET' : 'PUT'))
      throw new AuthError(
        405,
        'METHOD_NOT_ALLOWED',
        '此操作不支持该请求方法。',
      );
    return await manage(db, request, id, clock, key);
  } catch (error) {
    const e =
      error instanceof AuthError
        ? error
        : new AuthError(
            503,
            'COVER_UNAVAILABLE',
            '暂时无法确认封面，请用原文件和上传编号核对。',
          );
    return Response.json(
      { ok: false, code: e.code, error: e.message },
      {
        status: e.status,
        headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
      },
    );
  }
}
