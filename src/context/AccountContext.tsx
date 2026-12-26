import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Account } from '@/types/account';
import { accountApi } from '@/services/accountApi';
import { ApiError } from '@/services/httpApi';

interface AccountState {
  account: Account | null;
  status: 'checking' | 'ready' | 'failed';
}

interface Access extends AccountState {
  saving: boolean;
  refresh: () => void;
  change: (
    action: () => Promise<Account | null>,
    done?: () => void,
  ) => Promise<void>;
}

const Context = createContext<Access | null>(null);
const pending: AccountState = { account: null, status: 'checking' };

function sessionEnded(error: unknown) {
  return error instanceof ApiError && error.code === 'LOGIN_REQUIRED';
}

export function AccountProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AccountState>(pending);
  const reads = useRef<AbortController | null>(null);
  const revision = useRef(0);
  const writing = useRef(false);
  // ref 负责同一帧内的互斥，状态负责让所有可操作入口同步显示忙碌。
  const [saving, setSaving] = useState(false);
  const channel = useRef<BroadcastChannel | null>(null);

  const refresh = useCallback(() => {
    if (writing.current) return;
    reads.current?.abort();
    const controller = new AbortController();
    reads.current = controller;
    const { signal } = controller;
    accountApi
      .session(signal)
      .then((account) => {
        if (!signal.aborted) setState({ account, status: 'ready' });
      })
      .catch((error) => {
        if (signal.aborted) return;
        const visitor = error instanceof ApiError && error.status === 401;
        setState({ account: null, status: visitor ? 'ready' : 'failed' });
      });
  }, []);

  useEffect(() => {
    function invalidate() {
      revision.current++;
      reads.current?.abort();
      setState(pending);
    }
    function sync() {
      invalidate();
      refresh();
    }
    function show(event: PageTransitionEvent) {
      if (event.persisted) sync();
    }
    if (typeof BroadcastChannel === 'function') {
      channel.current = new BroadcastChannel('campus-account');
      channel.current.onmessage = sync;
    }
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('pagehide', invalidate);
    window.addEventListener('pageshow', show);
    return () => {
      reads.current?.abort();
      channel.current?.close();
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pagehide', invalidate);
      window.removeEventListener('pageshow', show);
    };
  }, [refresh]);

  async function change(
    action: () => Promise<Account | null>,
    done?: () => void,
  ) {
    if (writing.current) throw new Error('上一项操作还没完成，请稍后重试。');
    writing.current = true;
    setSaving(true);
    reads.current?.abort();
    const version = ++revision.current;
    try {
      const account = await action();
      // 跨标签退出或换号会提升版本，旧响应不得恢复资料或触发跳转。
      if (version !== revision.current) return;
      done?.();
      setState({ account, status: 'ready' });
      channel.current?.postMessage('refresh');
    } catch (error) {
      if (version !== revision.current) return;
      if (sessionEnded(error)) {
        setState({ account: null, status: 'ready' });
      }
      throw error;
    } finally {
      writing.current = false;
      setSaving(false);
      if (version !== revision.current) refresh();
    }
  }

  return (
    <Context.Provider value={{ ...state, saving, refresh, change }}>
      {children}
    </Context.Provider>
  );
}

export function useAccount() {
  const value = useContext(Context);
  if (!value) throw new Error('缺少账号会话。');
  return value;
}
