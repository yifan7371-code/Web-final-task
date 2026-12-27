import { useCallback, useEffect } from 'react';
import { useQuery } from '@/components/campus/helpers';
import { boardNow, opensAt, readBoard } from './attendance';

export function useBoard(id: string) {
  const read = useCallback(
    (signal: AbortSignal) => readBoard(id, signal),
    [id],
  );
  const query = useQuery(read);
  const { data, reload, error } = query;
  useEffect(() => {
    if (!data || error) return;
    const now = boardNow(data);
    const next = [
      opensAt(data.activity),
      data.activity.startTime,
      data.activity.endTime,
    ].find((t) => t > now);
    if (!next) return;
    const timer = window.setTimeout(
      reload,
      Math.min(Math.ceil(next - now) + 100, 2147483647),
    );
    return () => window.clearTimeout(timer);
  }, [data, error, reload]);
  useEffect(() => {
    function resume() {
      if (!document.hidden) reload();
    }
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    return () => {
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    };
  }, [reload]);
  return query;
}
