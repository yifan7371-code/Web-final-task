import { useCallback, useEffect, useRef, useState } from 'react';
import { useAccount } from '@/context/AccountContext';
import { ApiError } from '@/services/httpApi';

export const clockOptions = {
  timeZone: 'Asia/Shanghai',
  hourCycle: 'h23',
} as const;
const weekday = new Intl.DateTimeFormat('zh-CN', {
  ...clockOptions,
  weekday: 'short',
});
const stamps = new Intl.DateTimeFormat('zh-CN', {
  ...clockOptions,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});
export function timeRange({
  startTime,
  endTime,
}: {
  startTime: number;
  endTime: number;
}) {
  const start = fieldTime(startTime);
  const end = fieldTime(endTime);
  if (start.slice(0, 10) !== end.slice(0, 10))
    return stamp(startTime) + ' 至 ' + stamp(endTime);
  return (
    start.slice(5, 10).replace('-', '/') +
    ' ' +
    weekday.format(startTime) +
    ' · ' +
    start.slice(-5) +
    '–' +
    end.slice(-5)
  );
}
export const stamp = (t: number) => stamps.format(t);
export const fieldTime = (t: number) =>
  new Date(t + 8 * 3600000).toISOString().slice(0, 16);
export const detailPath = (id: string) => '/activities/' + id;
export const loginFor = (path: string) =>
  '/login?next=' + encodeURIComponent(path);

export function readable(error: unknown) {
  if (error instanceof ApiError && error.code === 'API_NOT_FOUND')
    return '此服务尚未开放，请稍后重试。';
  return error instanceof Error ? error.message : '操作未完成，请重试。';
}
export const uncertain = (e: unknown) =>
  e instanceof ApiError &&
  (e.status === 0 || e.status >= 500 || e.code === 'INVALID_RESPONSE');

// 每个独立区块有自己的取消信号。切换账号或场次时父组件按 ID 重挂载。
export function useJob() {
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { refresh } = useAccount();
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  const run = useCallback(
    async (work: (signal: AbortSignal) => Promise<void>) => {
      if (active.current) return;
      const controller = new AbortController();
      active.current = controller;
      setBusy(true);
      setError('');
      try {
        await work(controller.signal);
      } catch (e) {
        if (controller.signal.aborted) return;
        if (e instanceof ApiError && e.status === 401) refresh();
        setError(readable(e));
      } finally {
        if (active.current === controller) {
          active.current = null;
          setBusy(false);
        }
      }
    },
    [refresh],
  );
  return { run, busy, error, setError };
}

export function useQuery<T>(read: (signal: AbortSignal) => Promise<T>) {
  const { refresh } = useAccount();
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [version, bump] = useState(0);
  const reload = useCallback(() => bump((i) => i + 1), []);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setError('');
    setLoading(true);
    read(signal)
      .then((value) => {
        if (!signal.aborted) setData(value);
      })
      .catch((e) => {
        if (signal.aborted) return;
        if (e instanceof ApiError && e.status === 401) refresh();
        setError(readable(e));
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [read, version, refresh]);
  return { data, error, loading, reload };
}
