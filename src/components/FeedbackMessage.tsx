export interface Feedback {
  message: string;
  kind: 'success' | 'error';
}

export function FeedbackMessage({
  feedback,
  sticky = false,
  onDismiss,
}: {
  feedback: Feedback | null;
  sticky?: boolean;
  onDismiss?: () => void;
}) {
  return (
    <div
      className="action-feedback"
      data-sticky={sticky}
      data-kind={feedback?.kind}
    >
      <p role="status" aria-atomic="true">
        {feedback?.message}
      </p>
      {feedback && onDismiss && (
        <button className="button" type="button" onClick={onDismiss}>
          关闭提示
        </button>
      )}
    </div>
  );
}
