import {
  creationFields,
  isCreationReceipt,
  isHostedList,
  isRequestId,
  normalizeCreation,
  type CreateActivity,
} from '../../src/types/activityCreation';
import {
  AuthError,
  authJson,
  invalid,
  readFields,
  unauthorized,
} from './authHttp';
import { digest } from './password';
import { authNow, requireSession } from './sessions';

// 业务时钟与会话时钟独立。当前没有调时入口，绝不读取请求传来的“现在”。
const businessNow = () => Date.now();
type Session = Awaited<ReturnType<typeof requireSession>>;
type ReceiptRow = {
  requestId: string;
  operation: string;
  target: string;
  contentHash: string;
  activityId: string;
  rev: number;
  checkInEnabled: number;
};

const receiptSql = `SELECT request_id AS requestId, operation, target, content_hash AS contentHash,
  activity_id AS activityId, result_rev AS rev, check_in_enabled AS checkInEnabled
  FROM activity_requests WHERE request_id=? AND actor_id=?`;

function receipt(row: ReceiptRow) {
  const { requestId, operation, activityId, rev, checkInEnabled } = row;
  const data = {
    requestId,
    operation,
    activityId,
    rev,
    detailPath: '/activities/' + activityId,
    checkInEnabled: checkInEnabled === 1,
  };
  if (![0, 1].includes(checkInEnabled) || !isCreationReceipt(data))
    throw new Error();
  return data;
}

function conflict(): never {
  throw new AuthError(
    409,
    'REQUEST_CONFLICT',
    '该请求编号已用于其他内容，请先核对原发布结果。',
  );
}

async function publish(
  db: D1Database,
  session: Session,
  form: Required<CreateActivity>,
) {
  const { requestId, ...content } = form;
  const hash = await digest(JSON.stringify(content));
  const id = crypto.randomUUID();
  const actor = session.account.id;
  const now = businessNow();
  const time = authNow();

  // 一个批次内再次验证会话、尝试写入并取回结果。编号唯一，触发器同步保存回执。
  // 已成功的请求即便活动已开始，也可重读原回执；不能用先查后写来保证并发唯一性。
  const write = db
    .prepare(
      `INSERT INTO activities
    (id, title, category, description, location, start_time, end_time, capacity, waitlist_limit,
     check_in_enabled, organizer_id, created_at, create_request_id, create_hash)
    SELECT ?,?,?,?,?,?,?,?,?,?,s.user_id,?,?,? FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_digest=? AND s.user_id=? AND s.auth_version=u.auth_version AND s.expires_at>?
      AND ?>? AND NOT EXISTS (SELECT 1 FROM activity_requests WHERE request_id=?)
    ON CONFLICT(create_request_id) DO NOTHING`,
    )
    .bind(
      id,
      form.title,
      form.category,
      form.description,
      form.location,
      form.startTime,
      form.endTime,
      form.capacity,
      form.waitlistLimit,
      Number(form.checkInEnabled),
      now,
      requestId,
      hash,
      session.hash,
      actor,
      time,
      form.startTime,
      now,
      requestId,
    );
  const [, saved, state] = await db.batch<ReceiptRow | { used: number }>([
    write,
    db.prepare(receiptSql).bind(requestId, actor),
    db
      .prepare(
        `SELECT EXISTS(SELECT 1 FROM activity_requests WHERE request_id=?) AS used
      FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token_digest=? AND s.user_id=? AND s.auth_version=u.auth_version AND s.expires_at>?`,
      )
      .bind(requestId, session.hash, actor, time),
  ]);
  const current = state.results[0];
  if (!current || !('used' in current)) unauthorized();
  const row = saved.results[0];
  if (!row || !('operation' in row))
    return unconfirmed(current.used, form.startTime <= now);
  if (
    row.operation !== 'create' ||
    row.target !== 'activities' ||
    row.contentHash !== hash
  )
    conflict();
  return authJson(receipt(row), undefined, row.activityId === id ? 201 : 200);
}

function unconfirmed(used: number, expired: boolean): never {
  if (used) conflict();
  if (expired) invalid('活动开始时间必须晚于当前时间。');
  throw new Error();
}

async function hosted(db: D1Database, session: Session) {
  // 仅从当前会话取发起人，绝不接受客户端指定“本人”。
  const { results } = await db
    .prepare(
      `SELECT id, title, location, start_time AS startTime, rev,
    check_in_enabled AS checkInEnabled, status FROM activities
    WHERE organizer_id=? ORDER BY created_at DESC, id`,
    )
    .bind(session.account.id)
    .all<{ checkInEnabled: number }>();
  const entries = results.map((row) => ({
    ...row,
    checkInEnabled: row.checkInEnabled === 1,
  }));
  if (!isHostedList(entries)) throw new Error();
  return authJson(entries);
}

async function readReceipt(db: D1Database, session: Session, key: string) {
  if (!isRequestId(key)) invalid('请求编号格式无效。');
  const row = await db
    .prepare(receiptSql)
    .bind(key, session.account.id)
    .first<ReceiptRow>();
  // 其他人的编号和未确认的请求使用相同提示，避免暴露他人的处理结果。
  if (!row || row.operation !== 'create')
    throw new AuthError(
      404,
      'REQUEST_NOT_FOUND',
      '尚未查到这次发布，请保留输入并用原编号核对。',
    );
  return authJson(receipt(row));
}

function matchCreation(request: Request, path: string) {
  if (path === '/api/me/hosted-activities') return { kind: 'mine' } as const;
  if (request.method === 'POST' && /^\/api\/activities\/?$/.test(path))
    return { kind: 'create' } as const;
  const key = /^\/api\/activities\/requests\/([^/]+)$/.exec(path)?.[1];
  return key ? ({ kind: 'request', key } as const) : null;
}

export async function creationRoute(
  db: D1Database,
  request: Request,
  path: string,
) {
  const route = matchCreation(request, path);
  if (!route) return null;
  try {
    if (route.kind !== 'create' && request.method !== 'GET')
      throw new AuthError(405, 'METHOD_NOT_ALLOWED', '此接口仅支持查询。');
    const session = await requireSession(db, request);
    if (new URL(request.url).search) invalid('不接受额外的查询条件。');
    if (route.kind === 'mine') return await hosted(db, session);
    if (route.kind === 'request')
      return await readReceipt(db, session, route.key);
    const fields = await readFields(request, creationFields);
    const form = normalizeCreation(fields);
    if (!form) invalid('请检查活动内容、起止时间、名额、签到设置和请求编号。');
    return await publish(db, session, form);
  } catch (error) {
    // 响应丢失或数据库异常时不能断言失败或成功。保留请求编号供本人核对。
    const failure =
      error instanceof AuthError
        ? error
        : new AuthError(
            503,
            'ACTIVITY_UNAVAILABLE',
            '暂时无法确认活动数据，请稍后用原请求编号核对。',
          );
    return Response.json(
      { ok: false, code: failure.code, error: failure.message },
      {
        status: failure.status,
        headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
      },
    );
  }
}
