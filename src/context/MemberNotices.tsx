import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation } from 'react-router-dom';
import {
  getAgenda,
  getInbox,
  markInbox,
  type Inbox,
  type Notice,
  type Place,
  type Slot,
  type Agenda,
} from '@/services/memberApi';
import { getMyEnrollment } from '@/services/enrollmentApi';
import { current } from '@/domain/participantWeek';
import { ApiError } from '@/services/httpApi';
import { useAccount } from './AccountContext';
import { readable, useQuery } from '@/components/campus/helpers';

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
// 通知时间是写方取时，不能据此推断两次事务的提交先后。
// 接口按新到旧排序。只比较最终场地与时段，不重放中途变更。
function targets(agenda: Agenda, items: Notice[]) {
  const active = new Map(agenda.items.filter(current).map((s) => [s.id, s]));
  const history = new Set(
    agenda.items.filter((s) => !current(s)).map((s) => s.id),
  );
  const changes = new Set<string>();
  const ambiguous = new Set<Slot>();
  for (const n of items) {
    const slot = active.get(n.activityId);
    if (!slot) continue;
    if (n.kind === 'activity_cancelled') return null;
    if (n.kind === 'activity_changed') {
      if (changes.has(slot.id)) continue;
      changes.add(slot.id);
      if (moved(slot, n.after)) return null;
    }
    if (queueChange(slot, n)) {
      if (!history.has(slot.id)) return null;
      ambiguous.add(slot);
    }
  }
  return ambiguous;
}
function moved(slot: Slot, place: Place) {
  return (
    slot.startTime !== place.startTime ||
    slot.endTime !== place.endTime ||
    slot.location !== place.location
  );
}
function queueChange(slot: Slot, notice: Notice) {
  return (
    slot.status === 'waitlisted' &&
    (notice.kind === 'waitlist_promoted' ||
      notice.kind === 'waitlist_expired_1h')
  );
}
// 同场多次报名时，通知没有报名编号。只对有歧义的候补按场次核对一次。
async function stale(agenda: Agenda, items: Notice[], signal: AbortSignal) {
  const candidates = targets(agenda, items);
  if (!candidates) return true;
  for (const slot of candidates) {
    const own = await getMyEnrollment(slot.id, signal);
    signal.throwIfAborted();
    if (own.enrollmentId !== slot.enrollmentId || own.status !== slot.status)
      return true;
  }
  return false;
}
export function useMemberAgenda() {
  const { data } = useNotices();
  const agenda = useQuery(getAgenda);
  const { reload, data: snapshot, loading, error } = agenda;
  const last = useRef<number>();
  useEffect(() => {
    if (!data || !snapshot || loading || error) return;
    const count = data.items.length;
    const controller = new AbortController();
    function settle(changed: boolean) {
      if (controller.signal.aborted) return;
      last.current = count;
      if (changed) reload();
    }
    if (last.current === undefined)
      void stale(snapshot, data.items, controller.signal).then(settle, () =>
        settle(true),
      );
    else settle(last.current !== count);
    return () => controller.abort();
  }, [data, snapshot, loading, error, reload]);
  return agenda;
}
function same(first: Inbox | undefined, next: Inbox) {
  return (
    first?.items.length === next.items.length &&
    next.items.every(
      (n, i) =>
        n.id === first.items[i].id && n.readAt === first.items[i].readAt,
    )
  );
}
function confirmation(next: Inbox, targets?: string[]) {
  return targets && !verified(next, targets)
    ? '部分通知仍未读，请重试。'
    : undefined;
}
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
  interval: number,
) {
  const channel =
    typeof BroadcastChannel === 'function'
      ? new BroadcastChannel('campus-notice-refresh')
      : null;
  let active: AbortController | undefined;
  let disposed = false,
    writing = false;
  let timer: number | undefined;
  let dirty = false;
  function start() {
    window.clearTimeout(timer);
    active?.abort();
    active = new AbortController();
    return active.signal;
  }
  function finish(signal: AbortSignal) {
    if (signal.aborted) return;
    active = undefined;
    if (dirty) void reload(undefined, true);
    else if (!document.hidden) timer = window.setTimeout(visible, interval);
  }
  async function reload(targets?: string[], quiet = false) {
    if (disposed || writing) return;
    const signal = start();
    dirty = false;
    if (!quiet) update({ data, loading: true });
    try {
      const next = await getInbox(signal);
      if (signal.aborted) return;
      if (quiet && same(data, next)) return;
      data = next;
      update({ data, message: confirmation(next, targets) });
    } catch (e) {
      if (signal.aborted) return;
      data = undefined;
      update(failure(e, session));
    } finally {
      finish(signal);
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
        active = undefined;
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
    window.clearTimeout(timer);
    if (!document.hidden && !active) void reload(undefined, true);
  }
  // 前一次返回后才排下一次，合并聚焦和可见事件，慢读不被定时器中断。
  if (channel)
    channel.onmessage = () => {
      if (active) dirty = true;
      else void reload(undefined, true);
    };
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
      window.clearTimeout(timer);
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
      pathname === '/schedule' ? 10000 : 30000,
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
