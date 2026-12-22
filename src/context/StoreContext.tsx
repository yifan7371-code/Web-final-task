import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import * as mockApi from '@/services/mockApi';
import type {
  Activity,
  ApiResult,
  CreateActivityInput,
  EnrollmentRecord,
  NotificationItem,
  StoreSnapshot,
  UpdateActivityPatch,
} from '@/types';
import { useSession } from './SessionContext';

interface StoreContextValue {
  snapshot: StoreSnapshot | null;
  error: string;
  storageNotice: string;
  createActivity: (input: CreateActivityInput) => Promise<ApiResult<Activity>>;
  updateActivity: (
    id: string,
    patch: UpdateActivityPatch,
  ) => Promise<ApiResult<Activity>>;
  cancelActivity: (id: string, reason: string) => Promise<ApiResult<Activity>>;
  enrollOrWaitlist: (
    activityId: string,
  ) => Promise<ApiResult<EnrollmentRecord>>;
  withdrawEnrollment: (
    activityId: string,
  ) => Promise<ApiResult<EnrollmentRecord>>;
  sweepExpiredWaitlists: () => Promise<ApiResult<StoreSnapshot>>;
  markNotificationRead: (id: string) => Promise<ApiResult<NotificationItem[]>>;
  resetDemoData: () => Promise<ApiResult<StoreSnapshot>>;
}

const StoreContext = createContext<StoreContextValue | null>(null);

async function callApi<T>(
  request: () => Promise<ApiResult<T>>,
): Promise<ApiResult<T>> {
  try {
    return await request();
  } catch {
    return { ok: false, error: '活动数据暂时无法读取或保存，请重试。' };
  }
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const { now, currentUser, getEffectiveNow } = useSession();
  const [snapshot, setSnapshot] = useState<StoreSnapshot | null>(null);
  const [error, setError] = useState('');
  const [storageNotice, setStorageNotice] = useState('');
  const requests = useRef<Promise<unknown>>(Promise.resolve());

  // 同一页面的读写依次执行，确保较早的快照不会覆盖后完成的操作。
  const enqueue = useCallback(function enqueue<T>(request: () => Promise<T>) {
    const pending = requests.current.then(request);
    requests.current = pending.catch(() => undefined);
    return pending;
  }, []);

  const publish = useCallback((result: ApiResult<StoreSnapshot>) => {
    if (result.ok) setSnapshot(result.data);
    setStorageNotice(mockApi.getStorageNotice());
    setError(result.ok ? '' : result.error);
    return result;
  }, []);

  useEffect(() => {
    let active = true;
    void enqueue(async () => {
      if (!active) return;
      const result = await callApi(() => mockApi.fetchStoreSnapshot(now));
      if (active) publish(result);
    });
    return () => {
      active = false;
    };
  }, [enqueue, now, publish]);

  function mutate<T>(request: (at: number) => Promise<ApiResult<T>>) {
    return enqueue(async () => {
      const at = getEffectiveNow();
      const result = await callApi(() => request(at));
      // 报名或退出失败时，也可能已经发生到期清退。
      publish(await callApi(() => mockApi.fetchStoreSnapshot(at)));
      return result;
    });
  }

  return (
    <StoreContext.Provider
      value={{
        snapshot,
        error,
        storageNotice,
        createActivity: (input) =>
          mutate((at) => mockApi.createActivity(input, currentUser, at)),
        updateActivity: (id, patch) =>
          mutate((at) => mockApi.updateActivity(id, patch, currentUser, at)),
        cancelActivity: (id, reason) =>
          mutate((at) => mockApi.cancelActivity(id, reason, currentUser, at)),
        enrollOrWaitlist: (id) =>
          mutate((at) => mockApi.enrollOrWaitlist(id, currentUser, at)),
        withdrawEnrollment: (id) =>
          mutate((at) => mockApi.withdrawEnrollment(id, currentUser, at)),
        markNotificationRead: (id) =>
          mutate(() => mockApi.markNotificationRead(id, currentUser.id)),
        sweepExpiredWaitlists: () =>
          enqueue(async () =>
            publish(
              await callApi(() =>
                mockApi.sweepExpiredWaitlists(getEffectiveNow()),
              ),
            ),
          ),
        resetDemoData: () =>
          enqueue(async () =>
            publish(await callApi(() => mockApi.resetDemoData(Date.now()))),
          ),
      }}
    >
      {children}
    </StoreContext.Provider>
  );
}

export function useStore() {
  const store = useContext(StoreContext);
  if (!store) throw new Error('活动组件需要挂在 StoreProvider 内。');
  return store;
}
