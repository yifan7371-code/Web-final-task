import { useEffect, useId, useRef, useState } from 'react';
import { useStore } from '@/context/StoreContext';
import type { EnrollmentStatus } from '@/types';
import type { Feedback } from './FeedbackMessage';

const actionLabels = {
  enroll: '立即报名',
  waitlist: '排队候补',
  withdraw: '退出报名',
  'leave-waitlist': '取消候补',
};

export type EnrollmentActionKind = keyof typeof actionLabels;

interface EnrollmentActionProps {
  activityId: string;
  title: string;
  kind: EnrollmentActionKind;
  onFeedback: (feedback: Feedback) => void;
}

function successMessage(kind: EnrollmentActionKind, status: EnrollmentStatus) {
  if (status === 'enrolled') return '报名成功。';
  if (status === 'waitlisted') return '已加入候补队列。';
  return kind === 'leave-waitlist' ? '已取消候补。' : '已退出报名。';
}

export function EnrollmentAction({
  activityId,
  title,
  kind,
  onFeedback,
}: EnrollmentActionProps) {
  const { enrollOrWaitlist, withdrawEnrollment } = useStore();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const keepEnrollment = useRef<HTMLButtonElement>(null);
  const confirmationId = useId();
  const needsConfirmation = kind === 'withdraw';

  useEffect(() => {
    if (confirming) keepEnrollment.current?.focus();
  }, [confirming]);

  async function submit() {
    setPending(true);
    const leaving = kind === 'withdraw' || kind === 'leave-waitlist';
    const result = leaving
      ? await withdrawEnrollment(activityId)
      : await enrollOrWaitlist(activityId);
    const message = result.ok
      ? successMessage(kind, result.data.status)
      : result.error;
    onFeedback({
      message: `《${title}》 ${message}`,
      kind: result.ok ? 'success' : 'error',
    });
    setPending(false);
    setConfirming(false);
  }

  function keepBooking() {
    setConfirming(false);
    trigger.current?.focus();
  }

  return (
    <div className="enrollment-action">
      <button
        className={
          needsConfirmation || kind === 'leave-waitlist'
            ? 'button'
            : 'button button-primary'
        }
        type="button"
        ref={trigger}
        disabled={pending}
        aria-expanded={needsConfirmation ? confirming : undefined}
        aria-controls={confirming ? confirmationId : undefined}
        onClick={() =>
          needsConfirmation
            ? setConfirming((previous) => !previous)
            : void submit()
        }
      >
        {pending && !confirming ? '处理中…' : actionLabels[kind]}
      </button>
      {confirming && (
        <div
          className="withdraw-confirmation"
          id={confirmationId}
          role="group"
          aria-label="确认退出报名"
        >
          <p>确认退出《{title}》？退出后将释放你的报名名额。</p>
          <div className="control-group">
            <button
              className="button button-primary"
              type="button"
              disabled={pending}
              onClick={() => void submit()}
            >
              {pending ? '处理中…' : '确认退出'}
            </button>
            <button
              className="button"
              type="button"
              ref={keepEnrollment}
              disabled={pending}
              onClick={keepBooking}
            >
              保留报名
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
