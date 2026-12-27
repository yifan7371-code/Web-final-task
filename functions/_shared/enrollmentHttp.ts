import { isActivityId } from '../../src/domain/validators';
import { isRequestId } from '../../src/types/activityCreation';
import { commandOf, isEnrollmentResult } from '../../src/types/participation';
import { AuthError, authJson, invalid, readFields } from './authHttp';
import { requireSession } from './sessions';
import { digest } from './password';
import { withCurrentState, type State } from './enrollmentStore';
import { registration, decideAction } from './enrollmentRules';

function findEvent(state: State, id: string) {
  const event = state.activities.find((a) => a.id === id);
  if (!event)
    throw new AuthError(404, 'ACTIVITY_NOT_FOUND', '未找到这场活动。');
  return event;
}
function replay(state: State, id: string, actor: string, hash?: string) {
  const r = state.saved;
  if (
    !r?.result ||
    !['enroll', 'waitlist', 'withdraw'].includes(r.operation) ||
    r.activityId !== id ||
    r.owner !== actor ||
    (hash && hash !== r.hash)
  )
    return unavailableReceipt(hash);
  const result: unknown = JSON.parse(r.result);
  if (!isEnrollmentResult(result) || result.operation !== r.operation)
    throw new Error();
  return authJson(result);
}
function unavailableReceipt(hash?: string): never {
  if (hash)
    throw new AuthError(
      409,
      'REQUEST_CONFLICT',
      '该编号已用于其他请求，请先核对。',
    );
  throw new AuthError(
    404,
    'REQUEST_NOT_FOUND',
    '尚未查到本次操作，请保留原编号。',
  );
}
async function action(request: Request, me: boolean) {
  const fields = await readFields(request, [
    'requestId',
    'expectedRev',
    'operation',
    'enrollmentId',
    'joinRequestId',
  ]);
  const cmd = commandOf(fields);
  if (!cmd || (cmd.operation === 'withdraw') !== me)
    invalid('请核对本人选择、版本和原报名编号。');
  return cmd;
}
function errorResponse(error: unknown) {
  const failure =
    error instanceof AuthError
      ? error
      : new AuthError(
          503,
          'ENROLLMENT_UNAVAILABLE',
          '操作结果待确认，请用原编号核对。',
        );
  return Response.json(
    { ok: false, code: failure.code, error: failure.message },
    {
      status: failure.status,
      headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
    },
  );
}
function methodAllowed(method: string, me: boolean, key?: string) {
  if (method === 'GET') return me || Boolean(key);
  return !key && method === (me ? 'DELETE' : 'POST');
}
function validTarget(request: Request, id: string, key?: string) {
  return (
    isActivityId(id) &&
    !new URL(request.url).search &&
    (!key || isRequestId(key))
  );
}
export async function enrollmentRoute(
  db: D1Database,
  request: Request,
  path: string,
  clock: () => number = Date.now,
) {
  const route =
    /^\/api\/activities\/([^/]+)\/enrollments(?:\/(me)|\/requests\/([^/]+))?$/.exec(
      path,
    );
  if (!route) return null;
  const [, id, own, key] = route;
  const me = Boolean(own);
  try {
    if (!methodAllowed(request.method, me, key))
      throw new AuthError(405, 'METHOD_NOT_ALLOWED', '不支持此操作。');
    const viewer = await requireSession(db, request);
    const actor = viewer.account.id;
    if (!validTarget(request, id, key)) invalid();
    if (request.method === 'GET') {
      return await withCurrentState(
        db,
        viewer,
        key ?? null,
        (state) =>
          key
            ? replay(state, id, actor)
            : authJson(registration(state, findEvent(state, id), actor)),
        clock,
      );
    }
    const cmd = await action(request, me);
    const hash = await digest(JSON.stringify(cmd));
    // 原成功回执优先于版本、时间和当前报名判断。早先成功的退出重放不影响新报名。
    return await withCurrentState(
      db,
      viewer,
      cmd.requestId,
      (state) =>
        state.saved
          ? replay(state, id, actor, hash)
          : decideAction(state, findEvent(state, id), actor, cmd, hash),
      clock,
    );
  } catch (error) {
    return errorResponse(error);
  }
}
