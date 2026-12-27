import { useEffect, useRef, useState, type ReactNode } from 'react';
import { QueryNotice } from './RequestControls';
import type { Read, Write } from '@/services/activityCommunity';

export function Resource<T>({
  name,
  read,
  children,
}: {
  name: string;
  read: Read<T>;
  children: (data: T) => ReactNode;
}) {
  const [result, set] = useState<{ data: T } | 'error'>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    read(c.signal)
      .then((data) => {
        if (!c.signal.aborted) set({ data });
      })
      .catch(() => {
        if (!c.signal.aborted) set('error');
      });
    return () => c.abort();
  }, [read, attempt]);
  if (!result) return <QueryNotice message={'正在读取' + name + '…'} />;
  if (result === 'error')
    return (
      <QueryNotice
        failed
        message={name + '加载失败。'}
        retry={() => {
          set(undefined);
          retry((n) => n + 1);
        }}
      />
    );
  return <>{children(result.data)}</>;
}

// 同一帧互斥；失败时保留原输入及原请求号，改动内容后再生成新号。
export function useSubmission<T, R>(
  send: Write<T, R>,
  done: (result: R) => void,
) {
  const inflight = useRef<AbortController | null>(null);
  const previous = useRef<{ key: string; id: string }>();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => inflight.current?.abort(), []);
  async function submit(input: T) {
    if (inflight.current) return;
    const key = JSON.stringify(input);
    if (previous.current?.key !== key)
      previous.current = { key, id: crypto.randomUUID() };
    const c = new AbortController();
    inflight.current = c;
    setPending(true);
    setFailed(false);
    try {
      const saved = await send(input, previous.current.id, c.signal);
      if (c.signal.aborted) return;
      previous.current = undefined;
      done(saved);
      return true;
    } catch {
      if (!c.signal.aborted) setFailed(true);
    } finally {
      inflight.current = null;
      if (!c.signal.aborted) setPending(false);
    }
  }
  return { submit, pending, failed };
}
export function updatedAt(time: number) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(time);
}
