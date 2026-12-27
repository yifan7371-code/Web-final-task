import { isObject } from '@/types/publicActivity';
import { requestJson } from '@/services/httpApi';
import { getRoster } from '@/services/organizerApi';
import { readManagement, type Snapshot } from './Management';

export type AttendAction =
  | { method: 'generate'; previous: string | null }
  | { method: 'manual'; enrollmentId: string }
  | { method: 'revoke'; enrollmentId: string; checkedInAt: number };

export type Board = Snapshot & { received: number };
export const snapshotBoard = (snapshot: Snapshot): Board => ({
  ...snapshot,
  received: performance.now(),
});
export function boardNow(b: Board) {
  return b.roster.serverTime === undefined
    ? Date.now()
    : b.roster.serverTime + performance.now() - b.received;
}
export const official = (b: Snapshot) =>
  b.roster.entries.filter((row) => row.status === 'enrolled');

export function boardState(b: Board, now = boardNow(b)) {
  if (b.roster.status === 'cancelled' || b.activity.status === 'cancelled')
    return 'cancelled';
  if (!b.activity.checkInEnabled) return 'disabled';
  if (now >= b.activity.endTime) return 'ended';
  if (
    b.roster.checkinCode === undefined ||
    official(b).some((r) => r.checkedInAt === undefined)
  )
    return 'unavailable';
  return 'open';
}

export async function refreshBoard(previous: Board, signal: AbortSignal) {
  const { activity } = previous;
  const roster = await getRoster(activity.id, signal);
  if (roster.rev < previous.roster.rev)
    throw new Error('名单版本已变化，请重新核对。');
  if (roster.rev === activity.rev && activity.status === roster.status)
    return snapshotBoard({ activity, roster });
  return snapshotBoard(await readManagement(activity.id, signal));
}

export function ensureAction(board: Board, action: AttendAction) {
  if (boardState(board) !== 'open')
    throw new Error('当前无法操作，请重新核对名单。');
  if (action.method === 'generate') {
    if (action.previous !== board.roster.checkinCode)
      throw new Error('签到码已在另一端更新。');
    return;
  }
  const row = official(board).find(
    (r) => r.enrollmentId === action.enrollmentId,
  );
  const expected = action.method === 'manual' ? null : action.checkedInAt;
  if (!row || row.checkedInAt !== expected)
    throw new Error('此人的到场记录已变化，请重新核对。');
}

// 写入回包只作收件确认。新码、到场时间、人数一律以随后读取的本人管理名单为准。
export async function record(
  board: Board,
  action: AttendAction,
  signal: AbortSignal,
) {
  ensureAction(board, action);
  const path = `/api/activities/${board.activity.id}` as const;
  const revoke = action.method === 'revoke';
  const endpoint =
    action.method === 'generate'
      ? (`${path}/checkin-code` as const)
      : revoke
        ? (`${path}/checkins/${action.enrollmentId}` as const)
        : (`${path}/checkins` as const);
  const data =
    action.method === 'manual'
      ? { method: 'manual', enrollmentId: action.enrollmentId }
      : {};
  await requestJson(
    endpoint,
    (v): v is Record<string, unknown> | null =>
      v === null ||
      (isObject(v) &&
        (v.activityId === undefined || v.activityId === board.activity.id)),
    {
      signal,
      method: revoke ? 'DELETE' : 'POST',
      redirect: 'error',
      ...(!revoke && {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    },
  );
}

export function outcome(board: Board, action: AttendAction) {
  if (action.method === 'generate') {
    const code = board.roster.checkinCode;
    return code && code !== action.previous
      ? '新签到码已生效。'
      : '未确认新码，请核对后再操作。';
  }
  const row = official(board).find(
    (r) => r.enrollmentId === action.enrollmentId,
  );
  if (!row) return '名单有变化，请重新核对。';
  if (action.method === 'revoke' && row.checkedInAt === null)
    return '已撤销签到。';
  if (action.method === 'manual' && row.checkedInAt != null)
    return '已确认到场。';
  return '未确认本次操作，请核对最新名单。';
}
