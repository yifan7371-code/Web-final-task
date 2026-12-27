import { codeIssue, openingLead } from '@/domain/attendanceCode';
import { isTimestamp } from '@/domain/validators';
import { displayedNickname } from '@/types/account';
import { accountApi } from './accountApi';
import { getActivity, ApiError } from './httpApi';
import { getMyEnrollment } from './enrollmentApi';
import { participantApi, type Slot } from './participantSchedule';

export type RecordItem = Omit<Slot, 'status'> & {
  status: Slot['status'] | 'withdrawn';
  checkedAt?: number;
};
export interface History {
  today: number;
  items: RecordItem[];
}
export interface CheckIn {
  accountId: string;
  activityId: string;
  enrollmentId: string;
  now: number;
  checkedAt?: number;
  code?: string;
  expiresAt?: number;
}
export interface Ticket {
  slot: Slot;
  rev: number;
  enrollmentId: string;
  nickname: string;
  check?: CheckIn;
}
export { openingLead };

// 仅定义视图所需数据。签到和完整历史将在 A4 对接时由服务层转换。
export const ticketApi: {
  checkIn?: (id: string, signal: AbortSignal) => Promise<CheckIn>;
  history?: (accountId: string, signal: AbortSignal) => Promise<History>;
} = {};

export function validAttendance(item: RecordItem) {
  return (
    item.status === 'enrolled' &&
    item.checkInEnabled &&
    item.checkedAt !== undefined &&
    item.checkedAt >= item.startTime - openingLead &&
    item.checkedAt < item.endTime
  );
}
export function footprints(history: History) {
  return history.items.filter(
    (item) => item.endTime <= history.today && validAttendance(item),
  );
}
export function visibleCode(slot: Slot, check: CheckIn) {
  if (
    !slot.checkInEnabled ||
    slot.status !== 'enrolled' ||
    check.checkedAt !== undefined
  )
    return;
  if (!(check.now >= slot.startTime - openingLead && check.now < slot.endTime))
    return;
  if (
    typeof check.code !== 'string' ||
    codeIssue(check.code) ||
    !isTimestamp(check.expiresAt) ||
    check.expiresAt <= check.now
  )
    return;
  return check.code;
}
async function verifyViewer(accountId: string, signal: AbortSignal) {
  const viewer = await accountApi.session(signal);
  if (viewer.id !== accountId)
    throw new ApiError(401, 'LOGIN_REQUIRED', '账号已切换。');
  return viewer;
}
async function checkFor(
  slot: Slot,
  accountId: string,
  enrollmentId: string,
  signal: AbortSignal,
) {
  if (slot.status !== 'enrolled' || !slot.checkInEnabled || !ticketApi.checkIn)
    return;
  const check = await ticketApi.checkIn(slot.id, signal);
  if (
    !isTimestamp(check.now) ||
    check.accountId !== accountId ||
    check.activityId !== slot.id ||
    check.enrollmentId !== enrollmentId
  )
    throw new Error('签到信息与报名不一致');
  return check;
}
export async function loadTicket(
  accountId: string,
  id: string,
  signal: AbortSignal,
): Promise<Ticket | null> {
  const a = await getActivity(id, signal);
  const { status, position } = a.participation;
  if (!status || a.status !== 'open' || a.eligibility !== 'AUTHENTICATED')
    return null;
  const own = await getMyEnrollment(id, signal);
  if (own.status !== status || own.rev !== a.rev)
    throw new Error('报名状态已变化');
  const { title, startTime, endTime, location, checkInEnabled, rev } = a;
  const slot = {
    id,
    title,
    startTime,
    endTime,
    location,
    checkInEnabled,
    status,
    position,
  };
  const check = await checkFor(slot, accountId, own.enrollmentId, signal);
  const viewer = await verifyViewer(accountId, signal);
  // 与发起人名单按报名编号核对。昵称可能重复，操作请求编号不进入票面或日历。
  return {
    slot,
    rev,
    check,
    enrollmentId: own.enrollmentId,
    nickname: displayedNickname(viewer.nickname) || '昵称待修改',
  };
}
export async function loadHistory(
  accountId: string,
  signal: AbortSignal,
): Promise<History> {
  if (!ticketApi.history) return participantApi.load(accountId, signal);
  const history = await ticketApi.history(accountId, signal);
  await verifyViewer(accountId, signal);
  return history;
}
