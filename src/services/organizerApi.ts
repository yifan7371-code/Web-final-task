import { isActivityId } from '@/domain/validators';
import { type PublicActivity } from '@/types/publicActivity';
import {
  isManagementReceipt,
  isRoster,
  managementCommand,
  type ManagementReceipt,
  type ManagementCommand,
  type EditFields,
  type Roster,
} from '@/types/organizer';
import { ApiError, requestJson, getActivity } from './httpApi';

type Operation = ManagementCommand['operation'];
export type ManagementDraft = Readonly<{
  id: string;
  checkInEnabled: boolean;
  cmd: Readonly<ManagementCommand>;
}>;

// 这个作用域只属于当前页面和当前账号。跨标签切换、退出、改密及离开页面均丢弃旧回包。
export function managementScope(clear: () => void) {
  const controller = new AbortController();
  const channel =
    typeof BroadcastChannel === 'function'
      ? new BroadcastChannel('campus-account')
      : null;
  function dispose() {
    if (controller.signal.aborted) return;
    controller.abort();
    channel?.close();
    window.removeEventListener('pagehide', dispose);
    clear();
  }
  if (channel) channel.onmessage = dispose;
  window.addEventListener('pagehide', dispose);
  return { signal: controller.signal, dispose };
}

function validate(draft: ManagementDraft): ManagementDraft {
  const cmd = managementCommand(draft.cmd);
  if (
    !cmd ||
    !isActivityId(draft.id) ||
    typeof draft.checkInEnabled !== 'boolean'
  )
    throw new ApiError(400, 'INVALID_INPUT', '请核对活动、版本和本次操作。');
  return Object.freeze({
    id: draft.id,
    checkInEnabled: draft.checkInEnabled,
    cmd: Object.freeze(cmd),
  });
}
export function prepareEdit(item: PublicActivity, fields: Partial<EditFields>) {
  return validate({
    id: item.id,
    checkInEnabled: item.checkInEnabled,
    cmd: {
      ...fields,
      operation: 'edit',
      expectedRev: item.rev,
      requestId: crypto.randomUUID(),
    },
  });
}
export function prepareCancellation(
  item: PublicActivity,
  reason: string,
  confirmed: true,
) {
  return validate({
    id: item.id,
    checkInEnabled: item.checkInEnabled,
    cmd: {
      operation: 'cancel',
      expectedRev: item.rev,
      requestId: crypto.randomUUID(),
      reason,
      confirmed,
    },
  });
}

const commonErrors: Record<number, string[]> = {
  400: ['INVALID_INPUT'],
  401: ['LOGIN_REQUIRED'],
  403: ['ORGANIZER_REQUIRED'],
  404: ['ACTIVITY_NOT_FOUND'],
  503: ['MANAGEMENT_UNAVAILABLE'],
};
const conflicts = [
  'REQUEST_CONFLICT',
  'VERSION_CONFLICT',
  'ACTIVITY_STARTED',
  'ACTIVITY_CANCELLED',
];
const editOnly = ['SCHEDULE_CONFLICT', 'CAPACITY_TOO_LOW', 'WAITLIST_TOO_LOW'];
type Action = Operation | 'receipt' | 'roster';
function validError(action: Action, status: number, code: string) {
  if (action === 'receipt' && status === 404)
    return code === 'REQUEST_NOT_FOUND';
  if (commonErrors[status]?.includes(code)) return true;
  if (action === 'receipt' || action === 'roster') return false;
  return validWriteError(action, status, code);
}
function validWriteError(action: Operation, status: number, code: string) {
  if (status === 403) return code === 'ORIGIN_DENIED';
  if (status === 415) return code === 'JSON_REQUIRED';
  if (status !== 409) return false;
  return (
    conflicts.includes(code) || (action === 'edit' && editOnly.includes(code))
  );
}
function reply(action: Action) {
  return (status: number, body: Record<string, unknown>) => {
    const size = Object.keys(body).length;
    if (status === 200) return size === 2 && body.ok === true;
    return (
      size === 3 &&
      body.ok === false &&
      typeof body.error === 'string' &&
      !!body.error.trim() &&
      typeof body.code === 'string' &&
      validError(action, status, body.code)
    );
  };
}
export async function getRoster(id: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!isActivityId(id))
    throw new ApiError(400, 'INVALID_INPUT', '活动编号无效。');
  const result = await requestJson(
    `/api/activities/${id}/roster`,
    (v): v is Roster => isRoster(v) && v.activityId === id,
    { signal, redirect: 'error' },
    reply('roster'),
  );
  signal.throwIfAborted();
  return result;
}
function matches({ id, cmd, checkInEnabled }: ManagementDraft) {
  return (v: unknown): v is ManagementReceipt =>
    isManagementReceipt(v) &&
    v.activityId === id &&
    v.requestId === cmd.requestId &&
    v.operation === cmd.operation &&
    v.rev === cmd.expectedRev + 1 &&
    v.checkInEnabled === checkInEnabled;
}
function unknown(error: unknown) {
  return (
    error instanceof ApiError &&
    (error.status === 0 ||
      error.status >= 500 ||
      error.code === 'INVALID_RESPONSE')
  );
}
async function content(cmd: ManagementCommand) {
  const bytes = new TextEncoder().encode(JSON.stringify(cmd));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('');
}
// 人工重试也沿用原编号和原草稿。查不到时不能断言服务端没有保存。
export async function confirmManagement(
  input: ManagementDraft,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const draft = validate(input);
  const { id, cmd } = draft;
  try {
    const result = await requestJson(
      `/api/activities/${id}/management/requests/${cmd.requestId}`,
      matches(draft),
      {
        signal,
        redirect: 'error',
        headers: { 'X-Management-Content': await content(cmd) },
      },
      reply('receipt'),
    );
    signal.throwIfAborted();
    return { state: 'saved' as const, result };
  } catch (error) {
    signal.throwIfAborted();
    if (
      unknown(error) ||
      (error instanceof ApiError && error.code === 'REQUEST_NOT_FOUND')
    )
      return {
        state: 'pending' as const,
        draft,
        message: '结果待确认，请保留原操作并稍后核对。',
      };
    throw error;
  }
}
async function refresh(
  draft: ManagementDraft,
  signal: AbortSignal,
  error: ApiError,
) {
  const latest = await getActivity(draft.id, signal).catch((e) => {
    signal.throwIfAborted();
    if (unknown(e)) return null;
    throw e;
  });
  signal.throwIfAborted();
  return {
    state: 'conflict' as const,
    draft,
    latest,
    code: error.code,
    message: latest
      ? error.message
      : '最新场次暂时无法读取，请保留草稿并重新加载。',
  };
}
export async function submitManagement(
  input: ManagementDraft,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const draft = validate(input);
  const { id, cmd } = draft;
  const edit = cmd.operation === 'edit';
  try {
    const result = await requestJson(
      `/api/activities/${id}${edit ? '' : '/cancel'}`,
      matches(draft),
      {
        signal,
        method: edit ? 'PATCH' : 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cmd),
      },
      reply(cmd.operation),
    );
    signal.throwIfAborted();
    return { state: 'saved' as const, result };
  } catch (error) {
    signal.throwIfAborted();
    // 只有可识别的业务冲突才刷新场次。无法判断的回包只查一次原号，不擅自再写。
    if (unknown(error)) return confirmManagement(draft, signal);
    if (error instanceof ApiError && error.status === 409)
      return refresh(draft, signal, error);
    throw error;
  }
}
