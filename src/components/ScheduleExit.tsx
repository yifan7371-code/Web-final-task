import {
  createContext,
  useContext,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useLocation } from 'react-router-dom';
import {
  getMyEnrollment,
  prepareExit,
  submitEnrollment,
  confirmEnrollment,
} from '@/services/enrollmentApi';
import { getActivity, ApiError } from '@/services/httpApi';
import { useAccount } from '@/context/AccountContext';
import { readable } from '@/components/campus/helpers';
import type { Slot } from '@/services/memberApi';
import type { EnrollmentCommand } from '@/types/participation';

type Request = { item: Slot; cmd: EnrollmentCommand };
type Recovery = {
  pending?: Request;
  setPending: (value?: Request) => void;
};
const ExitContext = createContext<Recovery | null>(null);

// 仅在日程路径内持有未决命令。身份复核会卸载私有子页，
// 等本人重新确认才允许继续，复核失败或换号立即清除。
export function ScheduleRecovery({ children }: { children: ReactNode }) {
  const { account, status } = useAccount();
  const owner = status === 'ready' ? account?.id : undefined;
  const [saved, set] = useState<{ owner: string; request: Request }>();
  useLayoutEffect(() => {
    if (status !== 'checking' && saved && saved.owner !== owner) set(undefined);
  }, [saved, owner, status]);
  function setPending(request?: Request) {
    if (owner) set(request ? { owner, request } : undefined);
  }
  const pending = saved && saved.owner === owner ? saved.request : undefined;
  return (
    <ExitContext.Provider value={{ pending, setPending }}>
      {children}
    </ExitContext.Provider>
  );
}
type Check = { request: Request; button: HTMLButtonElement };

async function verify(item: Slot, signal: AbortSignal) {
  const { id } = item;
  const own = await getMyEnrollment(id, signal);
  signal.throwIfAborted();
  const event = await getActivity(id, signal);
  signal.throwIfAborted();
  if (
    own.enrollmentId !== item.enrollmentId ||
    own.status !== item.status ||
    own.rev !== event.rev ||
    event.participation.choice !== 'WITHDRAW' ||
    event.participation.status !== item.status
  )
    return null;
  if (
    event.title !== item.title ||
    event.startTime !== item.startTime ||
    event.endTime !== item.endTime ||
    event.location !== item.location
  )
    return null;
  return { item, cmd: prepareExit(own) };
}
function Confirmation({
  check,
  cancel,
  save,
}: {
  check: Check;
  cancel: () => void;
  save: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { item } = check.request;
  const queue = item.status === 'waitlisted';
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    dialog?.querySelector('button')?.focus();
    return () => dialog?.close();
  }, []);
  function keep() {
    ref.current?.close();
    cancel();
  }
  return (
    <dialog
      ref={ref}
      className="c-dialog exit-dialog"
      aria-labelledby="exit-title"
      aria-describedby="exit-impact"
      onCancel={(e) => {
        e.preventDefault();
        keep();
      }}
    >
      <h2 id="exit-title">{queue ? '退出候补' : '退出报名'}？</h2>
      <p id="exit-impact">
        《{item.title}》
        {queue
          ? '将移除你的候补位置，重新加入需要再次排队。'
          : '将释放你的正式名额，候补同学可能立即递补。'}
      </p>
      <div>
        <button className="c-btn solid" onClick={keep}>
          {queue ? '保留候补' : '保留报名'}
        </button>
        <button className="c-btn" onClick={save}>
          确认退出
        </button>
      </div>
    </dialog>
  );
}
function useRecovery() {
  const recovery = useContext(ExitContext);
  if (!recovery) throw new Error('缺少日程操作上下文。');
  return recovery;
}
export function useScheduleExit(reload: () => void) {
  const { pending, setPending } = useRecovery();
  const { key } = useLocation();
  const { refresh } = useAccount();
  const [check, setCheck] = useState<Check>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const active = useRef<{
    controller: AbortController;
    checking: boolean;
  } | null>(null);
  const focus = useRef(false);
  const status = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => () => active.current?.controller.abort(), []);
  useLayoutEffect(() => {
    // 查询参数和历史记录也会切换日程。仅终止未提交的核对。
    focus.current = false;
    setCheck(undefined);
    if (!active.current?.checking) return;
    active.current.controller.abort();
    active.current = null;
    setBusy(false);
  }, [key]);
  useEffect(() => {
    if (!message || busy) return;
    const frame = requestAnimationFrame(() => {
      if (focus.current) status.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [message, busy]);

  async function run(
    checking: boolean,
    task: (signal: AbortSignal) => Promise<void>,
  ) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = { controller, checking };
    focus.current = true;
    const { signal } = controller;
    setBusy(true);
    setMessage('');
    try {
      await task(signal);
    } catch (e) {
      if (signal.aborted) return;
      if (e instanceof ApiError && e.status === 401) refresh();
      setMessage(readable(e));
      reload();
    } finally {
      if (!signal.aborted) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  function exit(item: Slot, button: HTMLButtonElement) {
    if (check || pending) return;
    void run(true, async (signal) => {
      const request = await verify(item, signal);
      if (signal.aborted) return;
      if (request) setCheck({ request, button });
      else {
        setMessage('报名状态或场次已变化，请查看最新日程后重新确认。');
        reload();
      }
    });
  }
  function save(request: Request, lookup: boolean) {
    setCheck(undefined);
    void run(false, async (signal) => {
      // 已发送的命令只在本人日程和通知之间暂存，切回后可核对原号。
      setPending(request);
      const call = lookup ? confirmEnrollment : submitEnrollment;
      const result = await call(request.item.id, request.cmd, signal);
      if (signal.aborted) return;
      if (result.state === 'pending') {
        setMessage('退出结果待确认，请核对原操作。');
        return;
      }
      setPending(undefined);
      setMessage(
        result.state === 'saved'
          ? '已退出《' + request.item.title + '》。'
          : result.message,
      );
      reload();
    });
  }
  function cancel() {
    setCheck(undefined);
    check?.button.focus();
  }
  const feedback = (
    <>
      {check && (
        <Confirmation
          check={check}
          cancel={cancel}
          save={() => save(check.request, false)}
        />
      )}
      {(busy || message || pending) && (
        <div className="week-feedback" ref={status} role="status" tabIndex={-1}>
          {busy ? '正在核对报名…' : message || '退出结果待确认，请核对原操作。'}
          {pending && !busy && (
            <>
              <button onClick={() => save(pending, true)}>核对原操作</button>
              <button onClick={() => save(pending, false)}>按原编号重试</button>
            </>
          )}
        </div>
      )}
    </>
  );
  return { actions: { exit, busy: busy || !!pending }, feedback };
}
