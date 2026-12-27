import { isActivityId } from '../../src/domain/validators';
import { isRequestId } from '../../src/types/activityCreation';
import {
  isManagementReceipt,
  managementCommand,
  editFields,
  cancelFields,
} from '../../src/types/organizer';
import { AuthError, authJson, invalid, readFields } from './authHttp';
import { requireSession } from './sessions';
import { digest } from './password';
import { withCurrentState, type State } from './enrollmentStore';
import { manageEvent, owned } from './organizerRules';
import { roster } from './organizerRoster';

function routeFor(path: string, method: string) {
  const match =
    /^\/api\/activities\/([^/]+)(?:\/(roster|cancel|management\/requests\/([^/]+)))?$/.exec(
      path,
    );
  if (!match || (!match[2] && method !== 'PATCH')) return null;
  const [, id, segment, key] = match;
  const kind = !segment ? 'edit' : key ? 'receipt' : segment;
  return {
    id,
    kind,
    key,
    method: kind === 'edit' ? 'PATCH' : kind === 'cancel' ? 'POST' : 'GET',
  };
}
function unavailable(write: boolean): never {
  if (write)
    throw new AuthError(
      409,
      'REQUEST_CONFLICT',
      '此编号已用于其他请求，请核对原操作。',
    );
  throw new AuthError(
    404,
    'REQUEST_NOT_FOUND',
    '暂未查到本次操作，请保留原编号。',
  );
}
function receipt(
  state: State,
  id: string,
  actor: string,
  key: string,
  hash?: string,
) {
  const saved = state.saved;
  if (
    !saved?.result ||
    saved.owner !== actor ||
    saved.activityId !== id ||
    !['edit', 'cancel'].includes(saved.operation) ||
    (hash && saved.hash !== hash)
  )
    unavailable(Boolean(hash));
  return checkedReceipt(saved.result, saved.operation, key, id);
}
function checkedReceipt(
  result: string,
  operation: string,
  key: string,
  id: string,
) {
  const item: unknown = JSON.parse(result);
  if (
    !isManagementReceipt(item) ||
    item.operation !== operation ||
    item.requestId !== key ||
    item.activityId !== id
  )
    throw new Error();
  return authJson(item);
}
function verifyTarget(request: Request, id: string, key?: string) {
  if (
    !isActivityId(id) ||
    new URL(request.url).search ||
    (key && !isRequestId(key))
  )
    invalid();
  const forbidden = [
    'X-User-Id',
    'X-Actor-Id',
    'X-Organizer-Id',
    'X-Owner-Id',
    'X-Account-Id',
    'X-Participant-Id',
    'X-User',
    'X-Organizer',
  ];
  if (forbidden.some((h) => request.headers.has(h)))
    invalid('身份只由当前会话确定。');
}
function failure(e: unknown, rescheduling: boolean) {
  // 只匹配改期时 0008 触发器的完整 D1 错误，其他存储故障保留 503。
  if (
    rescheduling &&
    e instanceof Error &&
    e.message ===
      'D1_ERROR: active_checkin_blocks_reschedule: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_TRIGGER)'
  )
    e = new AuthError(
      409,
      'ACTIVE_CHECKINS',
      '已有正式报名者签到，请先核对到场情况。',
    );
  const err =
    e instanceof AuthError
      ? e
      : new AuthError(
          503,
          'MANAGEMENT_UNAVAILABLE',
          '暂时无法确认活动信息，请重试查询。',
        );
  return Response.json(
    { ok: false, code: err.code, error: err.message },
    {
      status: err.status,
      headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
    },
  );
}
async function readCommand(request: Request, kind: string) {
  const fields = await readFields(
    request,
    kind === 'edit' ? editFields : cancelFields,
  );
  const cmd = managementCommand({
    operation: kind,
    ...fields,
  });
  if (!cmd || cmd.operation !== kind)
    invalid('请检查活动资料、取消原因、确认选择及版本。');
  return cmd;
}
export async function organizerRoute(
  db: D1Database,
  request: Request,
  path: string,
  clock: () => number = Date.now,
) {
  const route = routeFor(path, request.method);
  if (!route) return null;
  const { id, kind, key, method } = route;
  let rescheduling = false;
  try {
    if (method !== request.method)
      throw new AuthError(405, 'METHOD_NOT_ALLOWED', '请求方法不符。');
    const viewer = await requireSession(db, request);
    const actor = viewer.account.id;
    verifyTarget(request, id, key);
    if (key) {
      // 仅凭原号也能人工查回执。封装核对时额外匹配草稿，防止同号异内容在断网后被误报为成功。
      const expected = request.headers.get('X-Management-Content');
      return await withCurrentState(
        db,
        viewer,
        key,
        (state) => {
          if (expected !== null && expected !== state.saved?.hash)
            unavailable(false);
          return receipt(state, id, actor, key);
        },
        clock,
      );
    }
    if (kind === 'roster') {
      await withCurrentState(
        db,
        viewer,
        null,
        (state) => {
          owned(state, id, actor);
          return new Response(null);
        },
        clock,
      );
      return await roster(db, viewer, id);
    }
    const cmd = await readCommand(request, kind);
    const hash = await digest(JSON.stringify(cmd));
    return await withCurrentState(
      db,
      viewer,
      cmd.requestId,
      (state) => {
        const event = owned(state, id, actor);
        // 先核对本人的原成功回执，旧操作重放不会把已改期或取消的场次改回去。
        if (state.saved) return receipt(state, id, actor, cmd.requestId, hash);
        const plan = manageEvent(state, event, cmd, hash);
        const next = plan.management?.event;
        if (!next) throw new Error();
        rescheduling =
          cmd.operation === 'edit' &&
          event.checkInEnabled === 1 &&
          (next.startTime !== event.startTime ||
            next.endTime !== event.endTime);
        return plan;
      },
      clock,
      true,
    );
  } catch (error) {
    return failure(error, rescheduling);
  }
}
