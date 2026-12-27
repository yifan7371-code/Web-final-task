import type { Activity, StoreSnapshot } from '../../src/types';
import type {
  EditCommand,
  ManagementCommand,
  ManagementReceipt,
} from '../../src/types/organizer';
import { findConflictingActivities } from '../../src/domain/conflict';
import {
  cancelActivity,
  refillAfterRelease,
  sweepExpiredWaitlists,
  countActivityEnrollments,
} from '../../src/domain/enrollment';
import { validateActivityLimits } from '../../src/domain/validators';
import { AuthError, invalid } from './authHttp';
import type { State, EventRow, Plan } from './enrollmentStore';

function conflict(code: string, message: string): never {
  throw new AuthError(409, code, message);
}
export function owned(state: State, id: string, actor: string) {
  const event = state.activities.find((a) => a.id === id);
  if (!event)
    throw new AuthError(404, 'ACTIVITY_NOT_FOUND', '未找到这场活动。');
  if (!event.organizerId || event.organizerId !== actor)
    throw new AuthError(
      403,
      'ORGANIZER_REQUIRED',
      '只有本场发起人可以管理活动。',
    );
  return event;
}
function changeFields(
  before: EventRow,
  cmd: EditCommand,
  now: number,
): Activity {
  const fields = {
    title: cmd.title ?? before.title,
    description: cmd.description ?? before.description,
    category: cmd.category ?? before.category,
    location: cmd.location ?? before.location,
    capacity: cmd.capacity ?? before.capacity,
    waitlistLimit: cmd.waitlistLimit ?? before.waitlistLimit,
    startTime: cmd.startTime ?? before.startTime,
    endTime: cmd.endTime ?? before.endTime,
  };
  const limits = validateActivityLimits(fields, now);
  if (!limits.ok) invalid(limits.error);
  return { ...before, ...fields };
}
function checkLimits(state: StoreSnapshot, event: Activity) {
  if (countActivityEnrollments(state, event.id, 'enrolled') > event.capacity)
    conflict('CAPACITY_TOO_LOW', '容量不能少于当前正式报名人数。');
  if (
    countActivityEnrollments(state, event.id, 'waitlisted') >
    event.waitlistLimit
  )
    conflict('WAITLIST_TOO_LOW', '候补上限不能少于当前候补人数。');
}
function edit(
  state: StoreSnapshot,
  event: EventRow,
  cmd: EditCommand,
  now: number,
) {
  const next = changeFields(event, cmd, now);
  checkLimits(state, next);
  const moved =
    next.startTime !== event.startTime || next.endTime !== event.endTime;
  const participants = state.enrollments.filter(
    (r) =>
      r.activityId === event.id &&
      (r.status === 'enrolled' || r.status === 'waitlisted'),
  );
  // 只看正式日程，半开区间允许前一场结束时下一场正好开始。
  if (
    moved &&
    participants.some(
      (r) =>
        r.status === 'enrolled' &&
        findConflictingActivities(state, r.userId, next).length,
    )
  )
    conflict('SCHEDULE_CONFLICT', '新时间与正式报名者的其他活动重叠。');
  // 先按旧时间清退，再固定收件人。同次变更带来的转正或清退各自单独告知。
  const recipients =
    moved || next.location !== event.location
      ? participants.filter((r) => !r.userId.startsWith('preview:')).length
      : 0;
  const updated = {
    ...state,
    activities: state.activities.map((a) => (a.id === event.id ? next : a)),
  };
  const swept = sweepExpiredWaitlists(updated, now);
  return {
    event: next,
    recipients,
    snapshot:
      moved || next.capacity > event.capacity
        ? refillAfterRelease(swept, now)
        : swept,
  };
}
function cancel(
  state: StoreSnapshot,
  event: EventRow,
  reason: string,
  now: number,
) {
  const change = cancelActivity(
    state,
    event.id,
    reason,
    { id: event.organizerId, name: '' },
    now,
  );
  if (!change.result.ok) throw new Error();
  // 先将本场有效记录转成历史，再逐场核对其余队列。每一次转正都会改变下一次日程判断。
  return {
    event: change.result.data,
    recipients: 0,
    snapshot: refillAfterRelease(change.snapshot, now),
  };
}
export function manageEvent(
  state: State,
  current: EventRow,
  cmd: ManagementCommand,
  hash: string,
): Plan {
  if (current.rev !== cmd.expectedRev)
    conflict('VERSION_CONFLICT', '活动或名单已变化，请刷新后核对草稿。');
  if (current.status === 'cancelled')
    conflict('ACTIVITY_CANCELLED', '活动已取消。');
  if (current.startTime <= state.now)
    conflict('ACTIVITY_STARTED', '活动已开始。');
  const clean = sweepExpiredWaitlists(state, state.now);
  const { event, recipients, snapshot } =
    cmd.operation === 'edit'
      ? edit(clean, current, cmd, state.now)
      : cancel(clean, current, cmd.reason, state.now);
  const result: ManagementReceipt = {
    activityId: current.id,
    operation: cmd.operation,
    requestId: cmd.requestId,
    rev: current.rev + 1,
    checkInEnabled: current.checkInEnabled === 1,
    status: event.status,
  };
  return { snapshot, result, hash, management: { event, recipients } };
}
