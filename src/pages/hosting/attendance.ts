import { isActivityId, isTimestamp } from '@/domain/validators';
import { activityTextField } from '@/types/activityCreation';
import { isObject, type PublicActivity } from '@/types/publicActivity';
import { requestJson } from '@/services/httpApi';
import { readManagement, type Snapshot } from './Management';

export type Arrival = {
  checkInId: string;
  enrollmentId: string;
  checkedInAt: number;
  method: 'scan' | 'manual';
};
export type Summary = {
  activityId: string;
  serverTime: number;
  enrolled: number;
  feedbackCount: number;
  averageRating: number | null;
  checkIns?: Arrival[];
};
type Receipt = Arrival & {
  nickname: string;
  count: number;
  duplicate: boolean;
};
type Reversal = { checkInId: string; revoked: true; count: number };
export type AttendAction =
  | { method: 'scan'; token: string }
  | { method: 'manual'; enrollmentId: string }
  | { method: 'revoke'; checkInId: string; enrollmentId: string };
export const opensAt = (a: PublicActivity) => a.startTime - 30 * 60000;

export function windowOf(a: PublicActivity, now: number) {
  if (a.status === 'cancelled') return 'cancelled';
  if (!a.checkInEnabled) return 'disabled';
  if (now < opensAt(a)) return 'early';
  if (now >= a.endTime) return 'ended';
  return 'open';
}
const count = (n: unknown): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
function validRating(v: Record<string, unknown>, eligible: number) {
  if (!count(v.feedbackCount) || v.feedbackCount > eligible) return false;
  if (!v.feedbackCount) return v.averageRating === null;
  return (
    typeof v.averageRating === 'number' &&
    v.averageRating >= 1 &&
    v.averageRating <= 5
  );
}
function arrival(v: unknown): v is Arrival {
  return (
    isObject(v) &&
    isActivityId(v.checkInId) &&
    isActivityId(v.enrollmentId) &&
    isTimestamp(v.checkedInAt) &&
    (v.method === 'scan' || v.method === 'manual')
  );
}
export const official = ({ roster }: Snapshot) =>
  roster.entries.filter((e) => e.status === 'enrolled');

function validArrivals(rows: unknown, snapshot: Snapshot) {
  if (!Array.isArray(rows) || !rows.every(arrival)) return false;
  const active = new Set(official(snapshot).map((e) => e.enrollmentId));
  const seen = new Set<string>();
  for (const r of rows) {
    if (!active.delete(r.enrollmentId) || seen.has(r.checkInId)) return false;
    if (windowOf(snapshot.activity, r.checkedInAt) !== 'open') return false;
    seen.add(r.checkInId);
  }
  return true;
}

// 正式名单给出分母，汇总给出有效登记。拒绝错场、未知成员及重复到场。
export function isSummary(v: unknown, snapshot: Snapshot): v is Summary {
  const { activity: a } = snapshot;
  if (
    !isObject(v) ||
    v.activityId !== a.id ||
    !isTimestamp(v.serverTime) ||
    v.enrolled !== official(snapshot).length
  )
    return false;
  if (!a.checkInEnabled)
    return !('checkIns' in v) && validRating(v, a.enrolled);
  return (
    Array.isArray(v.checkIns) &&
    validArrivals(v.checkIns, snapshot) &&
    validRating(v, v.checkIns.length)
  );
}

export const attendanceRate = (arrivals: number, total: number) =>
  total ? Number(((arrivals / total) * 100).toFixed(1)) + '%' : '暂无数据';
export async function readBoard(id: string, signal: AbortSignal) {
  const snapshot = await readManagement(id, signal);
  const summary = await requestJson(
    `/api/activities/${id}/summary`,
    (v): v is Summary => isSummary(v, snapshot),
    { signal, redirect: 'error' },
  );
  signal.throwIfAborted();
  return { ...snapshot, summary, loadedAt: performance.now() };
}
export type Board = Awaited<ReturnType<typeof readBoard>>;

function plausibleReceipt(v: unknown, limit: number): v is Receipt {
  if (!isObject(v) || !count(v.count) || typeof v.duplicate !== 'boolean')
    return false;
  return (
    !!activityTextField(v.nickname) &&
    v.count > 0 &&
    v.count <= limit &&
    arrival(v)
  );
}
function receipt(v: unknown, board: Board, action: AttendAction): v is Receipt {
  if (!plausibleReceipt(v, board.activity.enrolled)) return false;
  if (action.method === 'manual' && action.enrollmentId !== v.enrollmentId)
    return false;
  return (
    official(board).some((e) => e.enrollmentId === v.enrollmentId) &&
    windowOf(board.activity, v.checkedInAt) === 'open'
  );
}
export function ticketValue(raw: string) {
  const value = raw.trim();
  if (/^https?:|^\/|^www\./i.test(value))
    throw new Error('这是活动链接，请出示个人活动票。');
  if (!value || value.length > 512 || /[\s\u0000-\u001f]/.test(value))
    throw new Error('无法识别，请出示本场个人活动票。');
  return value;
}

export function boardNow(board: Board) {
  return board.summary.serverTime + performance.now() - board.loadedAt;
}
export function ensureAction(board: Board, action: AttendAction) {
  if (windowOf(board.activity, boardNow(board)) !== 'open')
    throw new Error('当前不在签到时段内，请刷新名单。');
  if (action.method === 'scan') {
    ticketValue(action.token);
    return;
  }
  if (!official(board).some((e) => e.enrollmentId === action.enrollmentId))
    throw new Error('请从本场正式名单选择。');
  if (
    action.method === 'revoke' &&
    !board.summary.checkIns?.some(
      (e) =>
        e.checkInId === action.checkInId &&
        e.enrollmentId === action.enrollmentId,
    )
  )
    throw new Error('这条签到已发生变化，请刷新名单。');
}

export async function record(
  board: Board,
  action: AttendAction,
  signal: AbortSignal,
) {
  ensureAction(board, action);
  const path = `/api/activities/${board.activity.id}/checkins` as const;
  const options: RequestInit = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    redirect: 'error',
  };
  if (action.method === 'revoke') {
    return requestJson(
      `${path}/${action.checkInId}/revoke`,
      (v): v is Reversal =>
        isObject(v) &&
        v.checkInId === action.checkInId &&
        v.revoked === true &&
        count(v.count) &&
        v.count <= board.activity.enrolled,
      { ...options, body: '{}' },
    );
  }
  return requestJson(path, (v): v is Receipt => receipt(v, board, action), {
    ...options,
    body: JSON.stringify(action),
  });
}
