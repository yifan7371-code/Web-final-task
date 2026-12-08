import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { DEMO_USERS } from '@/services/seed';
import type { DemoClockState, DemoUser } from '@/types';

const MINUTE_MS = 60 * 1000;
const REAL_CLOCK: DemoClockState = { enabled: false, offsetMs: 0 };

interface SessionContextValue {
  users: readonly DemoUser[];
  currentUser: DemoUser;
  clock: DemoClockState;
  now: number;
  getEffectiveNow: () => number;
  selectUser: (userId: string) => void;
  advanceClock: (minutes: 20 | 60) => void;
  restoreClock: () => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [currentUser, setCurrentUser] = useState<DemoUser>(DEMO_USERS[0]);
  const [clock, setClock] = useState<DemoClockState>(REAL_CLOCK);
  const [wallTime, setWallTime] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setWallTime(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const getEffectiveNow = useCallback(
    () => Date.now() + clock.offsetMs,
    [clock.offsetMs],
  );

  function selectUser(userId: string) {
    const user = DEMO_USERS.find(({ id }) => id === userId);
    if (user) setCurrentUser(user);
  }

  function advanceClock(minutes: 20 | 60) {
    setWallTime(Date.now());
    setClock((previous) => ({
      enabled: true,
      offsetMs: previous.offsetMs + minutes * MINUTE_MS,
    }));
  }

  function restoreClock() {
    setWallTime(Date.now());
    setClock(REAL_CLOCK);
  }

  return (
    <SessionContext.Provider
      value={{
        users: DEMO_USERS,
        currentUser,
        clock,
        now: wallTime + clock.offsetMs,
        getEffectiveNow,
        selectUser,
        advanceClock,
        restoreClock,
      }}
    >
      {children}
    </SessionContext.Provider>
  );
}

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error('会话组件需要挂在 SessionProvider 内。');
  return session;
}
