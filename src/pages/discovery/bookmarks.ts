import { useCallback, useEffect } from 'react';
import { useAccount } from '@/context/AccountContext';
import { useJob, useQuery } from '@/components/campus/helpers';
import { isActivityId } from '@/domain/validators';
import { requestJson } from '@/services/httpApi';
import { isObject } from '@/types/publicActivity';

const base = '/api/me/bookmarks';
const validList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every(isActivityId) && v.length === new Set(v).size;

// FR-25。大厅与详情共用相同的用户收藏接口，成功和丢回包都按服务器重读。
export function useBookmarks() {
  const { account } = useAccount();
  const read = useCallback(
    (signal: AbortSignal) =>
      account
        ? requestJson(base, validList, { signal })
        : Promise.resolve([] as string[]),
    [account],
  );
  const { data, reload, loading, error } = useQuery(read);
  const job = useJob();
  useEffect(() => {
    const sync = () => {
      if (!document.hidden && account && !job.busy) reload();
    };
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, [account, job.busy, reload]);
  function toggle(id: string) {
    if (!account || !data || loading || job.busy || error || !isActivityId(id))
      return;
    const bookmarked = !data.includes(id);
    void job.run(async (signal) => {
      try {
        await requestJson(
          `/api/me/bookmarks/${id}`,
          (v): v is { activityId: string; bookmarked: boolean } =>
            isObject(v) && v.activityId === id && v.bookmarked === bookmarked,
          {
            signal,
            method: bookmarked ? 'PUT' : 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          },
        );
      } finally {
        if (!signal.aborted) reload();
      }
    });
  }
  return {
    ids: data ?? [],
    error: job.error || error,
    disabled: loading || job.busy || !!error,
    loading,
    toggle,
    reload: () => {
      job.setError('');
      reload();
    },
  };
}
