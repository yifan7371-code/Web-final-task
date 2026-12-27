import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation } from 'react-router-dom';
import { getInbox, markInbox, type Inbox } from '@/services/memberApi';
import { ApiError } from '@/services/httpApi';
import { useAccount } from './AccountContext';
import { readable } from '@/components/campus/helpers';

type Snapshot = {
  data?: Inbox;
  error?: string;
  message?: string;
  writing?: boolean;
  loading?: boolean;
};
type Controls = { reload: () => void; mark: (id?: string) => void };
const initial: Snapshot = { loading: true };
const Context = createContext<Snapshot & Controls>({
  ...initial,
  reload: () => {},
  mark: () => {},
});
export const useNotices = () => useContext(Context);
function verified(box: Inbox, targets: string[]) {
  const read = new Set(box.items.filter((n) => n.read).map((n) => n.id));
  return targets.every((id) => read.has(id));
}
function failure(e: unknown, session: () => void): Snapshot {
  if (e instanceof ApiError && e.status === 401) {
    session();
    return { error: '请重新确认登录状态。' };
  }
  return { error: readable(e) };
}
// 每个账号、路由拥有独立请求。列表和角标只接受同一份已校验的快照。
function channelSession(
  update: (value: Snapshot) => void,
  session: () => void,
  data: Inbox | undefined,
) {
  const channel =
    typeof BroadcastChannel === 'function'
      ? new BroadcastChannel('campus-notice-refresh')
      : null;
  let active: AbortController | undefined;
  let disposed = false,
    writing = false;
  function start() {
    active?.abort();
    active = new AbortController();
    return active.signal;
  }
  async function reload(targets?: string[]) {
    if (disposed || writing) return;
    const signal = start();
    update({ data, loading: true });
    try {
      const next = await getInbox(signal);
      if (signal.aborted) return;
      data = next;
      const message =
        targets && !verified(next, targets)
          ? '部分通知仍未读，请重试。'
          : undefined;
      update({ data, message });
    } catch (e) {
      if (signal.aborted) return;
      data = undefined;
      update(failure(e, session));
    }
  }
  async function mark(id?: string) {
    if (disposed || writing || !data) return;
    const targets = data.items
      .filter((n) => !n.read && (!id || id === n.id))
      .map((n) => n.id);
    if (!targets.length) return;
    writing = true;
    const signal = start();
    update({ data, writing });
    await write(id, targets, signal);
  }
  async function write(
    id: string | undefined,
    targets: string[],
    signal: AbortSignal,
  ) {
    try {
      const next = await markInbox(signal, id);
      if (signal.aborted) return;
      if (verified(next, targets)) data = next;
    } catch (e) {
      if (signal.aborted) return;
      if (e instanceof ApiError && e.status === 401) {
        writing = false;
        data = undefined;
        update(failure(e, session));
        return;
      }
    }
    if (signal.aborted) return;
    // 写后包括丢回包都只重读，不重发 PATCH，不以旧列表覆盖新通知。
    writing = false;
    channel?.postMessage('refresh');
    void reload(targets);
  }
  function visible() {
    if (!document.hidden) void reload();
  }
  const timer = window.setInterval(visible, 60000);
  if (channel) channel.onmessage = () => void reload();
  window.addEventListener('focus', visible);
  document.addEventListener('visibilitychange', visible);
  void reload();
  return {
    reload: () => void reload(),
    mark,
    dispose() {
      disposed = true;
      active?.abort();
      channel?.close();
      window.clearInterval(timer);
      window.removeEventListener('focus', visible);
      document.removeEventListener('visibilitychange', visible);
    },
  };
}

export function NoticeProvider({ children }: { children: ReactNode }) {
  const { account, status, refresh } = useAccount();
  const owner = status === 'ready' ? account?.id : undefined;
  const { pathname, search } = useLocation();
  const inbox = pathname === '/schedule' && search === '?view=inbox';
  const [box, set] = useState<Snapshot & { owner?: string }>(initial);
  const controller = useRef<Controls | null>(null);
  const last = useRef<{ owner: string; data?: Inbox }>();
  useLayoutEffect(() => {
    if (!owner) {
      last.current = undefined;
      set(initial);
      return;
    }
    // 路由切换时，界面与新控制器接续同一账号的同一份已校验列表。
    const api = channelSession(
      (value) => {
        last.current = { owner, data: value.data };
        set({ ...value, owner });
      },
      refresh,
      last.current?.owner === owner ? last.current.data : undefined,
    );
    controller.current = api;
    return () => {
      controller.current = null;
      api.dispose();
    };
  }, [owner, pathname, inbox, refresh]);
  const current = owner && owner === box.owner ? box : initial;
  return (
    <Context.Provider
      value={{
        ...current,
        reload: () => controller.current?.reload(),
        mark: (id) => controller.current?.mark(id),
      }}
    >
      {children}
    </Context.Provider>
  );
}
