import {
  useEffect,
  useId,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react';
import { X } from 'lucide-react';

export function Dialog({
  title,
  children,
  close,
  locked = false,
  returnTo,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  locked?: boolean;
  returnTo?: RefObject<HTMLElement>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const element = ref.current!;
    const opener = returnTo?.current ?? document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected)
        opener.focus({ preventScroll: true });
    };
  }, [returnTo]);
  return (
    <dialog
      ref={ref}
      className="c-dialog"
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        if (!locked) close();
      }}
    >
      <div className="c-row">
        <h2 id={id}>{title}</h2>
        <button
          type="button"
          className="c-icon"
          aria-label="关闭"
          disabled={locked}
          onClick={close}
        >
          <X size={19} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
