import type {
  Activity,
  ApiResult,
  CreateActivityInput,
  DemoUser,
  EnrollmentRecord,
  NotificationItem,
  NotificationType,
  StoreSnapshot,
  UpdateActivityPatch,
} from '@/types';
import { findConflictingActivities } from './conflict';
import { isActivityId, isNonBlank, validateActivityForm } from './validators';

import {
  WAITLIST_CUTOFF_MS,
  queueFor,
  compareActivities,
  numberLegacy,
  nextQueueNo,
} from './queue';

export interface StoreChange<T> {
  snapshot: StoreSnapshot;
  result: ApiResult<T>;
}

type ActiveEnrollmentStatus = 'enrolled' | 'waitlisted';

export function isWaitlistOpen(activity: Activity, now: number): boolean {
  return (
    activity.status === 'open' && now < activity.startTime - WAITLIST_CUTOFF_MS
  );
}

export function countActivityEnrollments(
  snapshot: StoreSnapshot,
  activityId: string,
  status: ActiveEnrollmentStatus,
): number {
  return snapshot.enrollments.filter(
    (record) => record.activityId === activityId && record.status === status,
  ).length;
}

function isActiveEnrollment(record: EnrollmentRecord): boolean {
  return record.status === 'enrolled' || record.status === 'waitlisted';
}

function findActiveEnrollment(
  snapshot: StoreSnapshot,
  activityId: string,
  userId: string,
) {
  return snapshot.enrollments.find(
    (record) =>
      record.activityId === activityId &&
      record.userId === userId &&
      isActiveEnrollment(record),
  );
}

function getUpcomingActivity(
  snapshot: StoreSnapshot,
  id: string,
  now: number,
): ApiResult<Activity> {
  if (!isActivityId(id)) return { ok: false, error: '活动编号格式无效。' };
  const activity = snapshot.activities.find((item) => item.id === id);
  if (!activity) return { ok: false, error: '活动不存在。' };
  if (activity.status === 'cancelled')
    return { ok: false, error: '活动已取消。' };
  if (now >= activity.startTime) return { ok: false, error: '活动已开始。' };
  return { ok: true, data: activity };
}

export function getOwnedUpcomingActivity(
  snapshot: StoreSnapshot,
  id: string,
  user: DemoUser,
  now: number,
): ApiResult<Activity> {
  const activity = getUpcomingActivity(snapshot, id, now);
  if (!activity.ok) return activity;
  if (activity.data.organizerId !== user.id) {
    return { ok: false, error: '只有活动发起者可以执行此操作。' };
  }
  return activity;
}

function nextId(prefix: string, entries: { id: string }[]): string {
  const ids = new Set(entries.map((entry) => entry.id));
  let sequence = entries.length + 1;
  while (ids.has(`${prefix}-${sequence}`)) {
    sequence += 1;
  }
  return `${prefix}-${sequence}`;
}

function makeNotification(
  record: EnrollmentRecord,
  type: NotificationType,
  message: string,
  now: number,
): NotificationItem {
  return {
    id: `${type}-${record.id}`,
    userId: record.userId,
    activityId: record.activityId,
    type,
    message,
    read: false,
    createdAt: now,
  };
}

function applyEnrollmentChanges(
  snapshot: StoreSnapshot,
  changes: EnrollmentRecord[],
  notifications: NotificationItem[],
): StoreSnapshot {
  if (changes.length === 0 && notifications.length === 0) return snapshot;
  const byId = new Map(changes.map((record) => [record.id, record]));
  return {
    ...snapshot,
    enrollments: numberLegacy(snapshot.enrollments).map((record) => {
      const change = byId.get(record.id);
      return change ? { ...record, ...change } : record;
    }),
    notifications: [...snapshot.notifications, ...notifications],
  };
}

export function sweepExpiredWaitlists(
  snapshot: StoreSnapshot,
  now: number,
): StoreSnapshot {
  const expiringActivities = new Map(
    snapshot.activities
      .filter(
        (activity) =>
          activity.status === 'open' &&
          now >= activity.startTime - WAITLIST_CUTOFF_MS,
      )
      .map((activity) => [activity.id, activity]),
  );
  const expired = snapshot.enrollments.flatMap((record) => {
    const activity = expiringActivities.get(record.activityId);
    return activity && record.status === 'waitlisted'
      ? [{ record, activity }]
      : [];
  });
  return applyEnrollmentChanges(
    snapshot,
    expired.map(({ record }) => ({
      ...record,
      status: 'waitlist_expired',
      updatedAt: now,
    })),
    expired.map(({ record, activity }) =>
      makeNotification(
        record,
        'waitlist_expired_1h',
        `您候补的《${activity.title}》已进入开场前 1 小时，候补已自动取消。`,
        now,
      ),
    ),
  );
}

function chooseEnrollmentStatus(
  snapshot: StoreSnapshot,
  activity: Activity,
  userId: string,
  now: number,
): ApiResult<ActiveEnrollmentStatus> {
  const existing = findActiveEnrollment(snapshot, activity.id, userId);
  if (existing) {
    return {
      ok: false,
      error:
        existing.status === 'enrolled'
          ? '您已报名该活动。'
          : '您已在候补队列中。',
    };
  }
  if (findConflictingActivities(snapshot, userId, activity).length > 0) {
    return { ok: false, error: '该活动与您已报名的活动时间冲突。' };
  }
  if (
    countActivityEnrollments(snapshot, activity.id, 'enrolled') <
    activity.capacity
  ) {
    return { ok: true, data: 'enrolled' };
  }
  if (!isWaitlistOpen(activity, now)) {
    return {
      ok: false,
      error: '报名名额已满，距开场不足或恰好 60 分钟，候补已关闭。',
    };
  }
  if (
    countActivityEnrollments(snapshot, activity.id, 'waitlisted') >=
    activity.waitlistLimit
  ) {
    return { ok: false, error: '报名名额与候补名额均已满。' };
  }
  return { ok: true, data: 'waitlisted' };
}

export function enrollOrWaitlist(
  beforeSweep: StoreSnapshot,
  activityId: string,
  user: DemoUser,
  now: number,
): StoreChange<EnrollmentRecord> {
  const snapshot = sweepExpiredWaitlists(beforeSweep, now);
  const activity = getUpcomingActivity(snapshot, activityId, now);
  if (!activity.ok) return { snapshot, result: activity };

  const status = chooseEnrollmentStatus(snapshot, activity.data, user.id, now);
  if (!status.ok) return { snapshot, result: status };
  const numbered = numberLegacy(snapshot.enrollments);

  const record: EnrollmentRecord = {
    id: nextId('enrollment', snapshot.enrollments),
    activityId,
    userId: user.id,
    userName: user.name,
    status: status.data,
    ...(status.data === 'waitlisted'
      ? { queueNo: nextQueueNo(numbered, activityId) }
      : {}),
    createdAt: now,
    updatedAt: now,
  };
  return {
    snapshot: { ...snapshot, enrollments: [...numbered, record] },
    result: { ok: true, data: record },
  };
}

function notifySkippedConflict(
  snapshot: StoreSnapshot,
  activity: Activity,
  record: EnrollmentRecord,
  conflicts: Activity[],
  now: number,
) {
  const notification = makeNotification(
    record,
    'waitlist_skipped_conflict',
    `《${activity.title}》本轮递补因与已报名的${conflicts.map(({ title }) => `《${title}》`).join('、')}时间冲突而跳过。您的候补资格保留，可先退出冲突活动。`,
    now,
  );
  if (snapshot.notifications.some(({ id }) => id === notification.id))
    return snapshot;
  return applyEnrollmentChanges(snapshot, [], [notification]);
}

function promoteAvailableSeats(
  snapshot: StoreSnapshot,
  activity: Activity,
  now: number,
) {
  if (!isWaitlistOpen(activity, now)) return snapshot;
  const queue = queueFor(snapshot.enrollments, activity.id);
  let updated = snapshot;
  for (const record of queue) {
    if (
      countActivityEnrollments(updated, activity.id, 'enrolled') >=
      activity.capacity
    )
      break;
    const conflicts = findConflictingActivities(
      updated,
      record.userId,
      activity,
    );
    if (conflicts.length > 0) {
      updated = notifySkippedConflict(
        updated,
        activity,
        record,
        conflicts,
        now,
      );
      continue;
    }
    updated = applyEnrollmentChanges(
      updated,
      [{ ...record, status: 'enrolled', updatedAt: now }],
      [
        makeNotification(
          record,
          'waitlist_promoted',
          `您已替补报名《${activity.title}》。`,
          now,
        ),
      ],
    );
  }
  return updated;
}

// 释放正式时段时，另一个场次可能早有空位。按固定顺序逐场补位，
// 每次都用上次转正后的日程重新判断，避免同一人被补进两场撞期活动。
export function refillAfterRelease(snapshot: StoreSnapshot, now: number) {
  const queued = new Set(
    snapshot.enrollments
      .filter((r) => r.status === 'waitlisted')
      .map((r) => r.activityId),
  );
  return snapshot.activities
    .filter((a) => queued.has(a.id))
    .sort(compareActivities)
    .reduce((state, a) => promoteAvailableSeats(state, a, now), snapshot);
}

export function withdrawEnrollment(
  beforeSweep: StoreSnapshot,
  activityId: string,
  user: DemoUser,
  now: number,
): StoreChange<EnrollmentRecord> {
  const snapshot = sweepExpiredWaitlists(beforeSweep, now);
  const activity = getUpcomingActivity(snapshot, activityId, now);
  if (!activity.ok) return { snapshot, result: activity };

  const existing = findActiveEnrollment(snapshot, activityId, user.id);
  if (!existing)
    return {
      snapshot,
      result: { ok: false, error: '没有可退出的报名或候补记录。' },
    };

  const withdrawn: EnrollmentRecord = {
    ...existing,
    status: 'withdrawn',
    updatedAt: now,
  };
  const updated = applyEnrollmentChanges(snapshot, [withdrawn], []);

  return {
    snapshot:
      existing.status === 'enrolled'
        ? refillAfterRelease(updated, now)
        : updated,
    result: { ok: true, data: withdrawn },
  };
}

export function createActivity(
  snapshot: StoreSnapshot,
  input: CreateActivityInput,
  user: DemoUser,
  now: number,
): StoreChange<Activity> {
  const fields = validateActivityForm(input, now);
  if (!fields.ok) return { snapshot, result: fields };
  const activity: Activity = {
    ...fields.data,
    id: nextId('activity', snapshot.activities),
    organizerId: user.id,
    organizerName: user.name,
    status: 'open',
    createdAt: now,
  };
  return {
    snapshot: { ...snapshot, activities: [...snapshot.activities, activity] },
    result: { ok: true, data: activity },
  };
}

function rescheduleConflicts(
  snapshot: StoreSnapshot,
  before: Activity,
  after: Activity,
): boolean {
  if (before.startTime === after.startTime && before.endTime === after.endTime)
    return false;
  return snapshot.enrollments.some(
    (record) =>
      record.activityId === after.id &&
      record.status === 'enrolled' &&
      findConflictingActivities(snapshot, record.userId, after).length > 0,
  );
}

export function updateActivity(
  beforeSweep: StoreSnapshot,
  id: string,
  patch: UpdateActivityPatch,
  user: DemoUser,
  now: number,
): StoreChange<Activity> {
  const snapshot = sweepExpiredWaitlists(beforeSweep, now);
  const owned = getOwnedUpcomingActivity(snapshot, id, user, now);
  if (!owned.ok) return { snapshot, result: owned };

  const fields = validateActivityForm({ ...owned.data, ...patch }, now);
  if (!fields.ok) return { snapshot, result: fields };
  if (
    fields.data.capacity < countActivityEnrollments(snapshot, id, 'enrolled')
  ) {
    return {
      snapshot,
      result: { ok: false, error: '报名人数上限不能小于当前已报名人数。' },
    };
  }
  if (
    fields.data.waitlistLimit <
    countActivityEnrollments(snapshot, id, 'waitlisted')
  ) {
    return {
      snapshot,
      result: { ok: false, error: '候补人数上限不能小于当前候补人数。' },
    };
  }

  const activity = { ...owned.data, ...fields.data };
  if (rescheduleConflicts(snapshot, owned.data, activity)) {
    return {
      snapshot,
      result: {
        ok: false,
        error: '新时间与已报名人员的日程冲突，请选择其他时间。',
      },
    };
  }
  // 改期本身也可能跨过候补截止线，不能依赖页面下一次读取才清退。
  const updated = sweepExpiredWaitlists(
    {
      ...snapshot,
      activities: snapshot.activities.map((item) =>
        item.id === id ? activity : item,
      ),
    },
    now,
  );
  return {
    snapshot: promoteAvailableSeats(updated, activity, now),
    result: { ok: true, data: activity },
  };
}

export function cancelActivity(
  snapshot: StoreSnapshot,
  id: string,
  reason: string,
  user: DemoUser,
  now: number,
): StoreChange<Activity> {
  const owned = getOwnedUpcomingActivity(snapshot, id, user, now);
  if (!owned.ok) return { snapshot, result: owned };
  if (!isNonBlank(reason))
    return { snapshot, result: { ok: false, error: '取消原因不能为空。' } };

  const activity: Activity = {
    ...owned.data,
    status: 'cancelled',
    cancelReason: reason,
  };
  const affected = snapshot.enrollments.filter(
    (record) => record.activityId === id && isActiveEnrollment(record),
  );
  const affectedUsers = new Map(
    affected.map((record) => [record.userId, record]),
  );
  const activities = snapshot.activities.map((item) =>
    item.id === id ? activity : item,
  );
  const updated = applyEnrollmentChanges(
    { ...snapshot, activities },
    affected.map((record) => ({
      ...record,
      status: 'cancelled_by_activity',
      updatedAt: now,
    })),
    Array.from(affectedUsers.values(), (record) =>
      makeNotification(
        record,
        'activity_cancelled',
        `《${activity.title}》已取消。原因：${reason}`,
        now,
      ),
    ),
  );
  return { snapshot: updated, result: { ok: true, data: activity } };
}
