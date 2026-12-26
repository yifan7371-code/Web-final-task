import {
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean };

export function ActionButton({
  busy,
  disabled,
  children,
  className = '',
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      className={`button ${className}`}
      type={type}
      aria-busy={busy}
      disabled={disabled || busy}
    >
      {busy ? '提交中…' : children}
    </button>
  );
}

export function FormField({
  label,
  children,
  error,
}: {
  label: string;
  children: ReactNode;
  error?: string;
}) {
  return (
    <label className="field">
      {label}
      {children}
      {error && (
        <span role="alert" className="field-error">
          {error}
        </span>
      )}
    </label>
  );
}

export function ActionForm({
  disabled,
  children,
  submitLabel,
  errorId,
  onSave,
}: {
  children: ReactNode;
  submitLabel: string;
  errorId?: string;
  disabled?: boolean;
  onSave: (data: FormData) => Promise<void>;
}) {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <form
      className="action-form"
      aria-busy={busy}
      onSubmit={async (event) => {
        event.preventDefault();
        if (lock.current || disabled) return;
        lock.current = true;
        setBusy(true);
        setError('');
        try {
          await onSave(new FormData(event.currentTarget));
        } catch (reason) {
          setError(
            reason instanceof Error ? reason.message : '提交失败，请重试。',
          );
        } finally {
          lock.current = false;
          setBusy(false);
        }
      }}
    >
      {children}
      {error && (
        <p className="field-error" role="alert" id={errorId}>
          {error}
        </p>
      )}
      <ActionButton
        className="button-primary"
        disabled={disabled}
        busy={busy}
        type="submit"
      >
        {submitLabel}
      </ActionButton>
    </form>
  );
}

export function QueryNotice({
  message,
  retry,
  failed = false,
}: {
  message: string;
  failed?: boolean;
  retry?: () => void;
}) {
  return (
    <div className="query-notice">
      <p role={failed ? 'alert' : 'status'}>{message}</p>
      {retry && <ActionButton onClick={retry}>重新加载</ActionButton>}
    </div>
  );
}
