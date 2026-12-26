import { isActivityId } from '@/domain/validators';
import {
  commandOf,
  isRegistration,
  isEnrollmentResult,
  type ActiveRegistration,
  type EnrollmentCommand,
  type EnrollmentResult,
} from '@/types/participation';
import { ApiError, getActivity, requestJson } from './httpApi';

function path(id: string) {
  if (!isActivityId(id))
    throw new ApiError(400, 'INVALID_INPUT', '活动编号无效。');
  return `/api/activities/${id}/enrollments` as const;
}
export async function getMyEnrollment(id: string, signal: AbortSignal) {
  return requestJson(
    `${path(id)}/me`,
    (v): v is ActiveRegistration => isRegistration(v) && v.activityId === id,
    { signal },
  );
}
export function prepareJoin(
  rev: number,
  operation: 'enroll' | 'waitlist',
): EnrollmentCommand {
  return { requestId: crypto.randomUUID(), expectedRev: rev, operation };
}
export function prepareExit(own: ActiveRegistration): EnrollmentCommand {
  return {
    requestId: crypto.randomUUID(),
    operation: 'withdraw',
    expectedRev: own.rev,
    enrollmentId: own.enrollmentId,
    joinRequestId: own.joinRequestId,
  };
}
function matches(id: string, cmd: EnrollmentCommand) {
  return (value: unknown): value is EnrollmentResult =>
    isEnrollmentResult(value) &&
    value.activityId === id &&
    value.requestId === cmd.requestId &&
    value.operation === cmd.operation &&
    value.rev === cmd.expectedRev + 1 &&
    (cmd.operation !== 'withdraw' || value.enrollmentId === cmd.enrollmentId);
}

export async function getEnrollmentReceipt(
  id: string,
  cmd: EnrollmentCommand,
  signal: AbortSignal,
) {
  if (!commandOf(cmd))
    throw new ApiError(400, 'INVALID_INPUT', '请保留原操作。');
  return requestJson(
    `${path(id)}/requests/${cmd.requestId}`,
    matches(id, cmd),
    { signal },
  );
}
function pending(id: string, cmd: EnrollmentCommand) {
  return {
    state: 'pending' as const,
    id,
    cmd,
    message: '结果待确认，请先核对原编号。',
  };
}
function uncertain(error: unknown) {
  return (
    error instanceof ApiError &&
    (error.status === 0 ||
      error.status >= 500 ||
      error.code === 'INVALID_RESPONSE')
  );
}
// 未查到回执不能推断请求未保存。仅在用户明确重试时才再次发送完全相同的操作。
export async function confirmEnrollment(
  id: string,
  cmd: EnrollmentCommand,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  try {
    const result = await getEnrollmentReceipt(id, cmd, signal);
    signal.throwIfAborted();
    return { state: 'saved' as const, result };
  } catch (error) {
    signal.throwIfAborted();
    if (
      uncertain(error) ||
      (error instanceof ApiError && error.code === 'REQUEST_NOT_FOUND')
    )
      return pending(id, cmd);
    throw error;
  }
}
async function refreshConflict(
  id: string,
  cmd: EnrollmentCommand,
  signal: AbortSignal,
  error: ApiError,
) {
  const latest = await getActivity(id, signal).catch((err) => {
    signal.throwIfAborted();
    if (uncertain(err)) return null;
    throw err;
  });
  signal.throwIfAborted();
  return {
    state: 'conflict' as const,
    id,
    cmd,
    latest,
    code: error.code,
    message: error.message,
  };
}
// 每个账号和页面使用独立的 AbortController。注销、换号或离开页面时停止读写回显。
export async function submitEnrollment(
  id: string,
  input: EnrollmentCommand,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const cmd = commandOf(input);
  if (!cmd)
    throw new ApiError(400, 'INVALID_INPUT', '请核对原操作与报名编号。');
  const exit = cmd.operation === 'withdraw';
  try {
    const result = await requestJson(
      exit ? `${path(id)}/me` : path(id),
      matches(id, cmd),
      {
        method: exit ? 'DELETE' : 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cmd),
      },
    );
    signal.throwIfAborted();
    return { state: 'saved' as const, result };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ApiError && error.status === 409)
      return refreshConflict(id, cmd, signal, error);
    if (uncertain(error)) return confirmEnrollment(id, cmd, signal);
    throw error;
  }
}
