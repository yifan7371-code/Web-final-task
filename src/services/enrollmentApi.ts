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
// 只有当前动作确实可能得到的错误才可直接交给页面。回执查询本身不会返回抢位冲突。
const conflicts = {
  enroll: ['ALREADY_JOINED', 'TIME_CONFLICT', 'NO_SEAT'],
  waitlist: [
    'ALREADY_JOINED',
    'TIME_CONFLICT',
    'QUEUE_FULL',
    'WAITLIST_CLOSED',
    'SEATS_AVAILABLE',
  ],
  withdraw: ['ENROLLMENT_CHANGED'],
};
const common = [
  'REQUEST_CONFLICT',
  'VERSION_CONFLICT',
  'ACTIVITY_STARTED',
  'ACTIVITY_CANCELLED',
];
function validFailure(
  status: number,
  code: string,
  op?: EnrollmentCommand['operation'],
) {
  if (status === 401) return code === 'LOGIN_REQUIRED';
  if (status === 400) return code === 'INVALID_INPUT';
  if (status === 503) return code === 'ENROLLMENT_UNAVAILABLE';
  if (!op) return status === 404 && code === 'REQUEST_NOT_FOUND';
  return validWriteFailure(status, code, op);
}
function validWriteFailure(
  status: number,
  code: string,
  op: EnrollmentCommand['operation'],
) {
  switch (status) {
    case 403:
      return code === 'ORIGIN_DENIED';
    case 404:
      return code === 'ACTIVITY_NOT_FOUND';
    case 415:
      return code === 'JSON_REQUIRED';
    case 409:
      return common.includes(code) || conflicts[op].includes(code);
    default:
      return false;
  }
}
function checkReply(op?: EnrollmentCommand['operation']) {
  return (status: number, body: Record<string, unknown>) => {
    if (body.ok === true)
      return Object.keys(body).length === 2 && validSuccess(status, op);
    return (
      body.ok === false &&
      Object.keys(body).length === 3 &&
      typeof body.code === 'string' &&
      typeof body.error === 'string' &&
      body.error.trim() !== '' &&
      validFailure(status, body.code, op)
    );
  };
}
function validSuccess(status: number, op?: EnrollmentCommand['operation']) {
  return (
    status === 200 || (status === 201 && (op === 'enroll' || op === 'waitlist'))
  );
}
function matches(id: string, cmd: EnrollmentCommand, originalLimit?: number) {
  return (value: unknown): value is EnrollmentResult =>
    isEnrollmentResult(value, originalLimit) &&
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
  originalLimit?: number,
) {
  if (!commandOf(cmd))
    throw new ApiError(400, 'INVALID_INPUT', '请保留原操作。');
  return requestJson(
    `${path(id)}/requests/${cmd.requestId}`,
    matches(id, cmd, originalLimit),
    { signal },
    checkReply(),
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
  originalLimit?: number,
) {
  signal.throwIfAborted();
  try {
    const result = await getEnrollmentReceipt(id, cmd, signal, originalLimit);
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
    message: latest ? error.message : '未能核对最新名额，请重新加载活动。',
  };
}
// 每个账号和页面使用独立的 AbortController。注销、换号或离开页面时停止读写回显。
export async function submitEnrollment(
  id: string,
  input: EnrollmentCommand,
  signal: AbortSignal,
  originalLimit?: number,
) {
  signal.throwIfAborted();
  const cmd = commandOf(input);
  if (!cmd)
    throw new ApiError(400, 'INVALID_INPUT', '请核对原操作与报名编号。');
  const exit = cmd.operation === 'withdraw';
  try {
    const result = await requestJson(
      exit ? `${path(id)}/me` : path(id),
      matches(id, cmd, originalLimit),
      {
        method: exit ? 'DELETE' : 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cmd),
      },
      checkReply(cmd.operation),
    );
    signal.throwIfAborted();
    return { state: 'saved' as const, result };
  } catch (error) {
    signal.throwIfAborted();
    // 非 JSON 的 409 也可能发生在服务端写入之后。只查一次原号，不重发写请求。
    if (uncertain(error))
      return confirmEnrollment(id, cmd, signal, originalLimit);
    if (error instanceof ApiError && error.status === 409)
      return refreshConflict(id, cmd, signal, error);
    throw error;
  }
}
