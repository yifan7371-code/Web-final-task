import { useCallback } from 'react';
import { useAccount } from '@/context/AccountContext';
import { useJob, useQuery } from '@/components/campus/helpers';
import { isActivityId } from '@/domain/validators';
import { requestJson } from '@/services/httpApi';
import { isObject } from '@/types/publicActivity';

const base = '/api/me/bookmarks';
const validList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every(isActivityId) && v.length === new Set(v).size;

// FR-34 的地址按 02 表 16。响应校验集中在此，待 A3 补齐后与公共声明对照。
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
  function toggle(id: string) {
    if (!account || !data || loading || error || !isActivityId(id)) return;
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
