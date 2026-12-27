import { displayedNickname } from '@/types/account';
import { accountApi } from './accountApi';
import { getActivity, ApiError } from './httpApi';
import { getMyEnrollment } from './enrollmentApi';
import { type Slot } from './participantSchedule';

export interface Ticket {
  slot: Slot;
  rev: number;
  enrollmentId: string;
  nickname: string;
}
async function verifyViewer(accountId: string, signal: AbortSignal) {
  const viewer = await accountApi.session(signal);
  if (viewer.id !== accountId)
    throw new ApiError(401, 'LOGIN_REQUIRED', '账号已切换。');
  return viewer;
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
  const viewer = await verifyViewer(accountId, signal);
  // 与发起人名单按报名编号核对。昵称可能重复，操作请求编号不进入票面或日历。
  return {
    slot,
    rev,
    enrollmentId: own.enrollmentId,
    nickname: displayedNickname(viewer.nickname) || '昵称待修改',
  };
}
