import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAccount } from '@/context/AccountContext';
import {
  confirmEnrollment,
  getMyEnrollment,
  prepareExit,
  prepareJoin,
  submitEnrollment,
} from '@/services/enrollmentApi';
import { ApiError, getActivity } from '@/services/httpApi';
import type {
  ActiveRegistration,
  Choice,
  EnrollmentCommand,
} from '@/types/participation';
import type { PublicActivity } from '@/types/publicActivity';
import { ActionButton } from './RequestControls';

const unavailable: Partial<Record<Choice, string>> = {
  CANCELLED: '活动已取消。',
  STARTED: '活动已开始。',
  TIME_CONFLICT: '与本人已报名的其他活动时间冲突。',
  WAITLIST_CLOSED: '本场候补已截止。',
  QUEUE_FULL: '候补名额已满。',
};

const successText = {
  enroll: '报名成功。',
  waitlist: '已加入候补。',
  withdraw: '已退出本场活动。',
};

type Pending = { command: EnrollmentCommand; limit: number };
type Feedback = { message: string; error?: boolean };

interface Props {
  activity: PublicActivity;
  onActivity: (activity: PublicActivity) => void;
  onUnavailable: (message: string) => void;
}

export function ActivityParticipation(props: Props) {
  const { account, status, refresh } = useAccount();
  const { pathname, search } = useLocation();
  if (status === 'checking') return <p role="status">正在核对登录状态…</p>;
  if (status === 'failed') return <p>登录状态读取失败，请在导航栏重试。</p>;
  if (!account || props.activity.eligibility === 'LOGIN_REQUIRED') {
    const login = '/login?next=' + encodeURIComponent(pathname + search);
    return (
      <div className="control-group">
        <ActionButton disabled>报名</ActionButton>
        <Link className="page-link" to={login}>
          登录后报名
        </Link>
      </div>
    );
  }
  return <ParticipantActions {...props} refreshAccount={refresh} />;
}

function ParticipantActions({
  activity,
  onActivity,
  onUnavailable,
  refreshAccount,
}: Props & { refreshAccount: () => void }) {
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [exit, setExit] = useState<ActiveRegistration | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const exitTrigger = useRef<HTMLButtonElement>(null);
  const id = activity.id;

  useEffect(() => () => request.current?.abort(), []);

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    // 状态更新前的第二次点击也共用此锁。
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setFeedback(null);
    try {
      await action(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) {
        setExit(null);
        setPending(null);
        refreshAccount();
      }
      setFeedback({
        message: error instanceof Error ? error.message : '操作失败，请重试。',
        error: true,
      });
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function send(op: Pending, checkOnly = false) {
    await run(async (signal) => {
      const submit = checkOnly ? confirmEnrollment : submitEnrollment;
      const result = await submit(id, op.command, signal, op.limit);
      signal.throwIfAborted();
      setPending(result.state === 'pending' ? op : null);
      if (result.state === 'pending') {
        setFeedback({ message: result.message });
      } else if (result.state === 'conflict') {
        setFeedback({ message: result.message, error: true });
        if (result.latest) onActivity(result.latest);
        else onUnavailable(result.message);
      } else {
        const message = successText[op.command.operation];
        try {
          const latest = await getActivity(id, signal);
          signal.throwIfAborted();
          onActivity(latest);
          setFeedback({ message });
        } catch {
          if (!signal.aborted)
            onUnavailable(message + '未能读取最新状态，请重新加载。');
        }
      }
    });
  }

  function join(operation: 'enroll' | 'waitlist') {
    if (pending || request.current) return;
    void send({
      command: prepareJoin(activity.rev, operation),
      limit: activity.waitlistLimit,
    });
  }

  function inspectExit() {
    void run(async (signal) => {
      const own = await getMyEnrollment(id, signal);
      signal.throwIfAborted();
      setExit(own);
    });
  }

  function leave(own: ActiveRegistration) {
    if (request.current) return;
    setExit(null);
    void send({ command: prepareExit(own), limit: activity.waitlistLimit });
  }

  function keep() {
    setExit(null);
    exitTrigger.current?.focus();
  }

  function reload() {
    void run(async (signal) => {
      try {
        const latest = await getActivity(id, signal);
        signal.throwIfAborted();
        onActivity(latest);
      } catch (error) {
        if (signal.aborted) return;
        onUnavailable(
          error instanceof Error ? error.message : '活动读取失败，请重试。',
        );
      }
    });
  }

  return (
    <div className="public-participation">
      <div className="control-group">
        <ParticipationButton
          choice={activity.participation.choice}
          status={activity.participation.status}
          disabled={Boolean(pending || exit) || busy}
          exitTrigger={exitTrigger}
          join={join}
          inspectExit={inspectExit}
        />
        <ActionButton
          disabled={Boolean(pending || exit) || busy}
          onClick={reload}
        >
          刷新活动状态
        </ActionButton>
      </div>
      {exit && (
        <ExitConfirmation
          title={activity.title}
          own={exit}
          keep={keep}
          leave={leave}
        />
      )}
      {pending && (
        <div className="control-group">
          <ActionButton
            disabled={busy}
            onClick={() => void send(pending, true)}
          >
            核对上次操作
          </ActionButton>
          <ActionButton disabled={busy} onClick={() => void send(pending)}>
            重试原操作
          </ActionButton>
        </div>
      )}
      {busy && <p role="status">正在处理…</p>}
      {feedback && (
        <p role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>
      )}
    </div>
  );
}

function ParticipationButton({
  choice,
  status,
  disabled,
  exitTrigger,
  join,
  inspectExit,
}: {
  choice: Choice;
  status: ActiveRegistration['status'] | null;
  disabled: boolean;
  exitTrigger: React.RefObject<HTMLButtonElement>;
  join: (operation: 'enroll' | 'waitlist') => void;
  inspectExit: () => void;
}) {
  if (choice === 'WITHDRAW') {
    return (
      <button
        className="button"
        type="button"
        ref={exitTrigger}
        aria-disabled={disabled}
        onClick={() => {
          if (!disabled) inspectExit();
        }}
      >
        {status === 'waitlisted' ? '退出候补' : '退出报名'}
      </button>
    );
  }
  if (choice !== 'ENROLL' && choice !== 'WAITLIST') {
    return <p>{unavailable[choice] ?? '当前无法报名。'}</p>;
  }
  const waitlist = choice === 'WAITLIST';
  return (
    <ActionButton
      className="button-primary"
      disabled={disabled}
      onClick={() => join(waitlist ? 'waitlist' : 'enroll')}
    >
      {waitlist ? '加入候补' : '报名'}
    </ActionButton>
  );
}

function ExitConfirmation({
  title,
  own,
  keep,
  leave,
}: {
  title: string;
  own: ActiveRegistration;
  keep: () => void;
  leave: (own: ActiveRegistration) => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const queued = own.status === 'waitlisted';
  useEffect(() => cancel.current?.focus(), []);
  return (
    <div
      className="withdraw-confirmation"
      role="group"
      aria-label="确认退出"
      onKeyDown={(event) => {
        if (event.key === 'Escape') keep();
      }}
    >
      <p>
        确定退出《{title}》的{queued ? '候补' : '正式报名'}吗？
        {queued ? '退出后不保留原顺位。' : '退出后名额可能立即递补给候补同学。'}
      </p>
      <div className="control-group">
        <ActionButton className="button-primary" onClick={() => leave(own)}>
          确认退出
        </ActionButton>
        <button className="button" type="button" ref={cancel} onClick={keep}>
          {queued ? '保留候补' : '保留报名'}
        </button>
      </div>
    </div>
  );
}
