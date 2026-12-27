import { useCallback, useEffect, useRef, useState } from 'react';
import { readable, uncertain, useJob } from '@/components/campus/helpers';
import { useAccount } from '@/context/AccountContext';
import { ApiError } from '@/services/httpApi';
import type { Snapshot } from './Management';
import {
  boardState,
  boardNow,
  record,
  refreshBoard,
  snapshotBoard,
  outcome,
  type AttendAction,
} from './attendance';

function useDeadline(end: number, remaining: number) {
  const [expired, setExpired] = useState(0);
  useEffect(() => {
    if (remaining <= 0 || remaining > 2147483647) return;
    const timer = setTimeout(() => setExpired(end), Math.ceil(remaining) + 1);
    return () => clearTimeout(timer);
  }, [end, remaining]);
  return expired === end || remaining <= 0;
}

export function useBoard(snapshot: Snapshot) {
  const [board, setBoard] = useState(() => snapshotBoard(snapshot));
  const [failure, fail] = useState('');
  const [message, tell] = useState('');
  const [hidden, hide] = useState(document.hidden);
  const [pending, mark] = useState(false);
  const job = useJob();
  const { refresh } = useAccount();
  const pulling = useRef<AbortController | null>(null);
  const latest = useRef(board);
  const expired = useDeadline(
    board.activity.endTime,
    board.activity.endTime - boardNow(board),
  );
  const state =
    expired && board.activity.checkInEnabled ? 'ended' : boardState(board);
  const auto = state === 'open' && !job.busy && !failure && !hidden;

  const read = useCallback(
    async (action?: AttendAction) => {
      pulling.current?.abort();
      const ctrl = new AbortController();
      pulling.current = ctrl;
      try {
        const next = await refreshBoard(latest.current, ctrl.signal);
        if (ctrl.signal.aborted) return;
        latest.current = next;
        setBoard(next);
        fail('');
        if (action) tell(outcome(next, action));
      } catch (e) {
        if (ctrl.signal.aborted) return;
        if (e instanceof ApiError && e.status === 401) refresh();
        fail(readable(e));
      } finally {
        if (pulling.current === ctrl) {
          pulling.current = null;
          mark(false);
        }
      }
    },
    [refresh],
  );
  useEffect(
    () => () => {
      pulling.current?.abort();
    },
    [],
  );
  useEffect(() => {
    if (!auto) return;
    const timer = window.setTimeout(() => void read(), 4000);
    return () => clearTimeout(timer);
  }, [auto, read, board]);
  useEffect(() => {
    const resume = () => {
      hide(document.hidden);
      if (!document.hidden && !job.busy) {
        mark(true);
        void read();
      }
    };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    return () => {
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    };
  }, [read, job.busy]);

  function sync() {
    if (job.busy) return;
    tell('');
    job.setError('');
    mark(true);
    void read();
  }
  function submit(action: AttendAction) {
    if (state !== 'open' || failure || pending || hidden) return;
    pulling.current?.abort();
    tell('');
    return job.run(async (signal) => {
      try {
        await record(latest.current, action, signal);
      } catch (e) {
        if (!signal.aborted) await read();
        if (uncertain(e))
          throw new Error(
            '提交结果待确认，请核对名单和当前签到码，不要连续提交。',
          );
        throw e;
      }
      if (!signal.aborted) await read(action);
    });
  }
  return {
    board,
    state,
    failure,
    hidden,
    submit,
    sync,
    message,
    error: job.error,
    busy: job.busy || pending,
  };
}
