import type { EnrollmentRecord } from '../../src/types';
import { findConflictingActivities } from '../../src/domain/conflict';
import {
  countActivityEnrollments,
  isWaitlistOpen,
  withdrawEnrollment,
} from '../../src/domain/enrollment';
import { WAITLIST_CUTOFF_MS, queueFor } from '../../src/domain/queue';
import type {
  Choice,
  Participation,
  EnrollmentCommand,
  EnrollmentResult,
  ActiveRegistration,
} from '../../src/types/participation';
import type { State, EventRow, Plan } from './enrollmentStore';
import { AuthError } from './authHttp';

function current(state: State, event: EventRow, actor: string | null) {
  return state.enrollments.find(
    (r) => r.activityId === event.id && r.userId === actor,
  );
}
function choice(state: State, event: EventRow, actor: string | null): Choice {
  if (!actor) return 'LOGIN_REQUIRED';
  if (event.status === 'cancelled') return 'CANCELLED';
  if (event.startTime <= state.now) return 'STARTED';
  if (current(state, event, actor)) return 'WITHDRAW';
  if (findConflictingActivities(state, actor, event).length)
    return 'TIME_CONFLICT';
  if (countActivityEnrollments(state, event.id, 'enrolled') < event.capacity)
    return 'ENROLL';
  if (!isWaitlistOpen(event, state.now)) return 'WAITLIST_CLOSED';
  return countActivityEnrollments(state, event.id, 'waitlisted') <
    event.waitlistLimit
    ? 'WAITLIST'
    : 'QUEUE_FULL';
}
export function participation(
  state: State,
  event: EventRow,
  actor: string | null,
): Participation {
  const record = current(state, event, actor);
  return {
    choice: choice(state, event, actor),
    status:
      record?.status === 'waitlisted'
        ? 'waitlisted'
        : record
          ? 'enrolled'
          : null,
    position:
      record?.status === 'waitlisted'
        ? queueFor(state.enrollments, event.id).findIndex(
            (r) => r.id === record.id,
          ) + 1
        : null,
    cutoff: event.startTime - WAITLIST_CUTOFF_MS,
    waitlistOpen: isWaitlistOpen(event, state.now),
  };
}
export function registration(
  state: State,
  event: EventRow,
  actor: string,
): ActiveRegistration {
  const record = current(state, event, actor);
  if (!record?.joinRequestId)
    throw new AuthError(404, 'ENROLLMENT_NOT_FOUND', '没有本人的有效报名。');
  return {
    activityId: event.id,
    enrollmentId: record.id,
    joinRequestId: record.joinRequestId,
    status: record.status === 'enrolled' ? 'enrolled' : 'waitlisted',
    rev: event.rev,
  };
}

function conflict(code: string, message: string): never {
  throw new AuthError(409, code, message);
}
function checkChoice(allowed: Choice, op: EnrollmentCommand['operation']) {
  if (allowed === 'CANCELLED') conflict('ACTIVITY_CANCELLED', '活动已取消。');
  if (allowed === 'STARTED') conflict('ACTIVITY_STARTED', '活动已开始。');
  if (op === 'withdraw') return;
  if (allowed === 'WITHDRAW') conflict('ALREADY_JOINED', '已报名或正在候补。');
  if (allowed === 'TIME_CONFLICT')
    conflict(allowed, '与正式报名的活动时间冲突。');
  if (op === 'enroll' && allowed !== 'ENROLL')
    conflict('NO_SEAT', '名额已满，请刷新后自行选择是否候补。');
  if (op === 'waitlist') checkQueue(allowed);
}
function checkQueue(allowed: Choice) {
  if (allowed === 'ENROLL')
    conflict('SEATS_AVAILABLE', '还有余位，请自行选择是否报名。');
  if (allowed === 'QUEUE_FULL') conflict(allowed, '候补已满。');
  if (allowed !== 'WAITLIST')
    conflict('WAITLIST_CLOSED', '距开场不超过 60 分钟，候补已关闭。');
}
function leave(
  state: State,
  event: EventRow,
  actor: string,
  command: Extract<EnrollmentCommand, { operation: 'withdraw' }>,
) {
  const own = current(state, event, actor);
  // 仅凭活动和当前用户退出会误伤后来重新报名的人。核对原报名及首次入队请求。
  if (
    !own ||
    own.id !== command.enrollmentId ||
    own.joinRequestId !== command.joinRequestId
  )
    conflict('ENROLLMENT_CHANGED', '原报名已失效或不属于本人，请重新核对。');
  const change = withdrawEnrollment(
    state,
    event.id,
    { id: actor, name: '' },
    state.now,
  );
  if (!change.result.ok) throw new Error();
  return { snapshot: change.snapshot, record: change.result.data };
}
function join(state: State, event: EventRow, actor: string, queued: boolean) {
  const record: EnrollmentRecord = {
    id: crypto.randomUUID(),
    userId: actor,
    userName: '',
    activityId: event.id,
    status: queued ? 'waitlisted' : 'enrolled',
    createdAt: state.now,
    updatedAt: state.now,
    // 上限和顺位看有效队列，发号看包括清退、退出及已转正的全部历史。
    ...(queued ? { queueNo: event.lastNo + 1 } : {}),
  };
  return {
    snapshot: { ...state, enrollments: [...state.enrollments, record] },
    record,
  };
}
export function decideAction(
  state: State,
  event: EventRow,
  actor: string,
  command: EnrollmentCommand,
  hash: string,
): Plan {
  if (event.rev !== command.expectedRev)
    conflict('VERSION_CONFLICT', '名额或队列有变化，请刷新核对。');
  const { operation, requestId } = command;
  checkChoice(choice(state, event, actor), operation);
  const { record, snapshot } =
    operation === 'withdraw'
      ? leave(state, event, actor, command)
      : join(state, event, actor, operation === 'waitlist');
  const result: EnrollmentResult = {
    activityId: event.id,
    requestId,
    operation,
    rev: event.rev + 1,
    enrollmentId: record.id,
    status:
      operation === 'withdraw'
        ? 'withdrawn'
        : operation === 'waitlist'
          ? 'waitlisted'
          : 'enrolled',
    position:
      operation === 'waitlist'
        ? queueFor(snapshot.enrollments, event.id).length
        : null,
  };
  return { snapshot, result, hash };
}
