import {
  cancelActivity as cancelActivityChange,
  createActivity as createActivityChange,
  enrollOrWaitlist as enrollOrWaitlistChange,
  sweepExpiredWaitlists as sweepWaitlistChanges,
  updateActivity as updateActivityChange,
  withdrawEnrollment as withdrawEnrollmentChange,
} from '@/domain/enrollment';
import type { StoreChange } from '@/domain/enrollment';
import type {
  Activity,
  ApiResult,
  CreateActivityInput,
  DemoUser,
  EnrollmentRecord,
  NotificationItem,
  StoreSnapshot,
  UpdateActivityPatch,
} from '@/types';
import { createSeedSnapshot } from './seed';
export { getStorageNotice } from './storage';
import {
  loadStoreSnapshot,
  readStoredSnapshot,
  saveStoreSnapshot,
} from './storage';

function runChange<T>(
  now: number,
  update: (snapshot: StoreSnapshot) => StoreChange<T>,
): ApiResult<T> {
  const before = loadStoreSnapshot(now);
  const { snapshot, result } = update(before);
  if (snapshot !== before) saveStoreSnapshot(snapshot);
  return structuredClone(result);
}

export async function fetchStoreSnapshot(
  now: number,
): Promise<ApiResult<StoreSnapshot>> {
  const before = loadStoreSnapshot(now);
  const snapshot = sweepWaitlistChanges(before, now);
  if (snapshot !== before) saveStoreSnapshot(snapshot);
  return { ok: true, data: structuredClone(snapshot) };
}

export async function createActivity(
  input: CreateActivityInput,
  user: DemoUser,
  now: number,
): Promise<ApiResult<Activity>> {
  return runChange(now, (snapshot) =>
    createActivityChange(snapshot, input, user, now),
  );
}

export async function updateActivity(
  id: string,
  patch: UpdateActivityPatch,
  user: DemoUser,
  now: number,
): Promise<ApiResult<Activity>> {
  return runChange(now, (snapshot) =>
    updateActivityChange(snapshot, id, patch, user, now),
  );
}

export async function cancelActivity(
  id: string,
  reason: string,
  user: DemoUser,
  now: number,
): Promise<ApiResult<Activity>> {
  return runChange(now, (snapshot) =>
    cancelActivityChange(snapshot, id, reason, user, now),
  );
}

export async function enrollOrWaitlist(
  activityId: string,
  user: DemoUser,
  now: number,
): Promise<ApiResult<EnrollmentRecord>> {
  return runChange(now, (snapshot) =>
    enrollOrWaitlistChange(snapshot, activityId, user, now),
  );
}

export async function withdrawEnrollment(
  activityId: string,
  user: DemoUser,
  now: number,
): Promise<ApiResult<EnrollmentRecord>> {
  return runChange(now, (snapshot) =>
    withdrawEnrollmentChange(snapshot, activityId, user, now),
  );
}

export async function sweepExpiredWaitlists(
  now: number,
): Promise<ApiResult<StoreSnapshot>> {
  return fetchStoreSnapshot(now);
}

export async function markNotificationRead(
  id: string,
  userId: string,
): Promise<ApiResult<NotificationItem[]>> {
  const snapshot = readStoredSnapshot();
  if (!snapshot) return { ok: true, data: [] };

  const changed = snapshot.notifications
    .filter(
      (item) =>
        item.userId === userId &&
        !item.read &&
        (id === 'all' || item.id === id),
    )
    .map((item) => ({ ...item, read: true }));
  if (changed.length === 0) return { ok: true, data: [] };

  const byId = new Map(changed.map((item) => [item.id, item]));
  saveStoreSnapshot({
    ...snapshot,
    notifications: snapshot.notifications.map(
      (item) => byId.get(item.id) ?? item,
    ),
  });
  return { ok: true, data: structuredClone(changed) };
}

export async function resetDemoData(
  now: number,
): Promise<ApiResult<StoreSnapshot>> {
  const snapshot = createSeedSnapshot(now);
  saveStoreSnapshot(snapshot);
  return { ok: true, data: structuredClone(snapshot) };
}
