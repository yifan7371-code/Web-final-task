import { useEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { useStore } from '@/context/StoreContext';
import type { Activity } from '@/types';

interface CancelModalProps {
  activity: Activity;
  affected: number;
  onClose: (cancelled: boolean) => void;
}

export function CancelModal({ activity, affected, onClose }: CancelModalProps) {
  const { cancelActivity } = useStore();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    input.current?.focus();
    return () => element?.close();
  }, []);

  function handleTab(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== 'Tab') return;
    const first = input.current;
    const last = confirm.current;
    if (event.shiftKey && event.target === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && event.target === last) {
      event.preventDefault();
      first?.focus();
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (!reason.trim()) {
      setError('请填写取消原因，不能只输入空格。');
      input.current?.focus();
      return;
    }
    setSaving(true);
    const result = await cancelActivity(activity.id, reason.trim());
    if (result.ok) {
      onClose(true);
    } else {
      setSaving(false);
      setError(result.error);
    }
  }

  return (
    <dialog
      className="cancel-dialog"
      ref={dialog}
      aria-labelledby="cancel-heading"
      aria-describedby="cancel-impact"
      onKeyDown={handleTab}
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onClose(false);
      }}
    >
      <form onSubmit={submit} noValidate>
        <h2 id="cancel-heading">确认取消《{activity.title}》？</h2>
        <p id="cancel-impact">
          取消后无法恢复。
          {affected > 0
            ? '将向 ' +
              affected +
              ' 位报名和候补同学发送原因，并释放已占用的时间。'
            : '这场活动暂无报名或候补人员。'}
        </p>
        <div className="field">
          <label htmlFor="cancel-reason">取消原因</label>
          <textarea
            ref={input}
            id="cancel-reason"
            required
            rows={3}
            readOnly={saving}
            placeholder="例如，场地临时关闭，活动改期。"
            value={reason}
            aria-invalid={!!error}
            aria-describedby={error ? 'cancel-error' : undefined}
            onChange={(event) => {
              setReason(event.currentTarget.value);
              setError('');
            }}
          />
          {error && (
            <p role="alert" className="field-error" id="cancel-error">
              {error}
            </p>
          )}
        </div>
        <div className="control-group">
          <button
            type="button"
            className="button"
            onClick={() => onClose(false)}
            disabled={saving}
          >
            保留活动
          </button>
          <button
            ref={confirm}
            className="button button-danger"
            type="submit"
            disabled={saving}
          >
            {saving ? '正在取消…' : '确认取消'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
