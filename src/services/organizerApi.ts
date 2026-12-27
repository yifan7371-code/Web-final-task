import { combine, readBoard } from './checkinView';
import type { Roster as RawRoster } from '@/types/organizerContract';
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

export class StaleManagementRead extends Error {
  readonly code = 'STALE_MANAGEMENT';
  constructor() {
    super('已有更新的活动资料，请忽略本次读取。');
  }
}

// 一场活动的预览和名单共用版本下限，但同版刷新只与同类读取比较顺序。
// 例如改昵称不改变活动版本，较早发出的名单仍可能带有旧昵称。
function managementVersions(signal: AbortSignal) {
  let latest = 0;
  let sequence = 0;
  const delivered = { preview: 0, roster: 0 };
  function remember(rev: number) {
    signal.throwIfAborted();
    // 原号查回或重放只证明当时保存成功。成功照常交付，不能倒退到历史版本。
    latest = Math.max(latest, rev);
  }
  function begin(resource: keyof typeof delivered) {
    signal.throwIfAborted();
    const ticket = ++sequence;
    return (rev: number) => {
      signal.throwIfAborted();
      if (rev < latest || (rev === latest && ticket < delivered[resource]))
        return false;
      remember(rev);
      delivered[resource] = ticket;
      return true;
    };
  }
  async function read<T extends { rev: number }>(
    resource: keyof typeof delivered,
    load: () => Promise<T>,
  ) {
    const accept = begin(resource);
    const result = await load();
    if (!accept(result.rev)) throw new StaleManagementRead();
    return result;
  }
  async function save(draft: ManagementDraft) {
    const accept = begin('preview');
    const result = await submitManagement(draft, signal);
    signal.throwIfAborted();
    if (result.state === 'saved') remember(result.result.rev);
    // 409 所附的详情也是一次预览。即使它迟到，仍要把真实冲突和原草稿交还调用方。
    if (
      result.state === 'conflict' &&
      result.latest &&
      !accept(result.latest.rev)
    ) {
      return {
        ...result,
        latest: null,
        message: '活动又有变化，请保留草稿并重新加载。',
      };
    }
    return result;
  }
  async function confirm(draft: ManagementDraft) {
    const result = await confirmManagement(draft, signal);
    signal.throwIfAborted();
    if (result.state === 'saved') remember(result.result.rev);
    return result;
  }
  return { read, save, confirm };
}

// 每个账号、每场活动各建一个作用域。跨标签切换、退出、改密及离开页面均丢弃旧回包。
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
  return {
    signal: controller.signal,
    dispose,
    ...managementVersions(controller.signal),
  };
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
const editOnly = [
  'SCHEDULE_CONFLICT',
  'CAPACITY_TOO_LOW',
  'WAITLIST_TOO_LOW',
  'ACTIVE_CHECKINS',
];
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
export async function getRawRoster(id: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!isActivityId(id))
    throw new ApiError(400, 'INVALID_INPUT', '活动编号无效。');
  const result = await requestJson(
    `/api/activities/${id}/roster`,
    (v): v is RawRoster => isRoster(v) && v.activityId === id,
    { signal, redirect: 'error' },
    reply('roster'),
  );
  signal.throwIfAborted();
  return result;
}
// 管理视图单独校验三份响应。先确认签到开关，最后用严格名单封住读取区间。
// 即便人数没变，退出重报也会让版本不符。最多追加一次完整核对。
export async function getRoster(
  id: string,
  signal: AbortSignal,
): Promise<Roster> {
  signal.throwIfAborted();
  if (!isActivityId(id))
    throw new ApiError(400, 'INVALID_INPUT', '活动编号无效。');
  for (let attempt = 0; attempt < 2; attempt++) {
    const activity = await getActivity(id, signal);
    signal.throwIfAborted();
    const board = activity.checkInEnabled ? await readBoard(id, signal) : null;
    signal.throwIfAborted();
    const roster = await getRawRoster(id, signal);
    signal.throwIfAborted();
    const view = combine(activity, board, roster);
    if (view) return view;
  }
  throw new Error('活动、报名或到场记录已变化，请重新加载核对。');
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
