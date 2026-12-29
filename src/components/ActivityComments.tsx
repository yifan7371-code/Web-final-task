import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { MessageSquare, Reply, Trash2 } from 'lucide-react';
import { useAccount } from '@/context/AccountContext';
import {
  listComments,
  postComment,
  deleteComment,
  validComment,
  type ActivityComment,
} from '@/services/detailApi';
import { ApiError } from '@/services/httpApi';
import {
  useJob,
  useQuery,
  loginFor,
  detailPath,
  stamp,
  uncertain,
} from './campus/helpers';
import { ActionButton, QueryNotice } from './RequestControls';

type Controls = {
  busy: boolean;
  writing: boolean;
  send: (text: string, done: () => void, parentId?: string) => void;
  remove: (item: ActivityComment) => void;
};

function Composer({
  controls,
  parent,
  close,
}: {
  controls: Controls;
  parent?: ActivityComment;
  close?: () => void;
}) {
  const [draft, set] = useState('');
  const valid = validComment(draft);
  function sent() {
    set('');
    close?.();
  }
  return (
    <form
      className={parent ? 'comment-reply-form' : undefined}
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) controls.send(draft, sent, parent?.id);
      }}
    >
      <label>
        {parent ? '回复 ' + parent.nickname : '发表评论'}
        <textarea
          autoFocus={!!parent}
          rows={parent ? 2 : 3}
          value={draft}
          disabled={controls.writing}
          placeholder={
            parent ? '以活动发起人身份回复' : '讨论集合地点、活动安排或注意事项'
          }
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !e.nativeEvent.isComposing) close?.();
          }}
        />
      </label>
      <div className="section-heading">
        <CommentCount draft={draft} />
        <div className="control-group">
          {close && (
            <ActionButton disabled={controls.writing} onClick={close}>
              取消回复
            </ActionButton>
          )}
          <ActionButton
            type="submit"
            className="button-primary"
            disabled={controls.busy || !valid}
          >
            {parent ? '发送回复' : '发表'}
          </ActionButton>
        </div>
      </div>
    </form>
  );
}

function CommentContent({
  item,
  controls,
  children,
}: {
  item: ActivityComment;
  controls: Controls;
  children?: ReactNode;
}) {
  const [confirm, set] = useState(false);
  const { account } = useAccount();
  const { busy, remove } = controls;
  const label = item.parentId ? '回复' : '评论';
  return (
    <>
      <div className="comment-meta">
        <strong>{item.nickname}</strong>
        {item.isOrganizer && <span className="status-label">发起人</span>}
        <time dateTime={new Date(item.createdAt).toISOString()}>
          {stamp(item.createdAt)}
        </time>
        {account && item.canDelete && (
          <div className="comment-actions">
            {children}
            <button
              type="button"
              className="comment-delete"
              disabled={busy}
              onClick={() => set(true)}
            >
              <Trash2 size={15} aria-hidden="true" />
              删除{label}
            </button>
          </div>
        )}
      </div>
      <p>{item.content}</p>
      {confirm && (
        <div
          role="group"
          aria-label={'确认删除' + label}
          className="control-group"
        >
          <span>
            {item.parentId
              ? '确定删除这条回复？'
              : '确定删除这条评论及其下方的所有回复？'}
          </span>
          <ActionButton disabled={busy} onClick={() => set(false)}>
            保留
          </ActionButton>
          <ActionButton
            disabled={busy}
            onClick={() => {
              set(false);
              remove(item);
            }}
          >
            确认删除
          </ActionButton>
        </div>
      )}
    </>
  );
}

function Thread({
  item,
  replies,
  controls,
}: {
  item: ActivityComment;
  replies?: ActivityComment[];
  controls: Controls;
}) {
  const [editing, edit] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  function close() {
    edit(false);
    requestAnimationFrame(() =>
      trigger.current?.focus({ preventScroll: true }),
    );
  }
  return (
    <li className="comment-thread" data-comment-id={item.id}>
      <CommentContent item={item} controls={controls}>
        {item.canReply && (
          <button
            type="button"
            className="comment-reply"
            ref={trigger}
            disabled={controls.busy}
            aria-expanded={editing}
            onClick={() => edit(!editing)}
          >
            <Reply size={16} aria-hidden="true" />
            回复
          </button>
        )}
      </CommentContent>
      {replies && (
        <ul
          className="comment-replies"
          aria-label={'对' + item.nickname + '的回复'}
        >
          {replies.map((reply) => (
            <li key={reply.id}>
              <CommentContent item={reply} controls={controls} />
            </li>
          ))}
        </ul>
      )}
      {editing && item.canReply && (
        <Composer controls={controls} parent={item} close={close} />
      )}
    </li>
  );
}
export function ActivityComments({ id }: { id: string }) {
  const { account } = useAccount();
  const read = useCallback(
    (signal: AbortSignal) => listComments(id, signal),
    [id],
  );
  const { data, error, loading, reload } = useQuery(read);
  const job = useJob();
  const [notice, show] = useState('');
  const busy = job.busy || loading;

  function change(
    write: (signal: AbortSignal) => Promise<unknown>,
    message: string,
    done?: () => void,
  ) {
    if (busy) return;
    void job.run(async (signal) => {
      show('');
      try {
        await write(signal);
        signal.throwIfAborted();
        done?.();
        show(message);
        reload();
      } catch (e) {
        if (uncertain(e)) {
          reload();
          throw new Error('操作结果待确认，请核对评论列表后再决定是否重试。');
        }
        if (e instanceof ApiError && e.code === 'COMMENT_NOT_FOUND') reload();
        throw e;
      }
    });
  }
  const controls: Controls = {
    busy,
    writing: job.busy,
    send: (text, done, parentId) =>
      change(
        (signal) => postComment(id, text, signal, parentId),
        parentId ? '回复已发送。' : '评论已发表。',
        done,
      ),
    remove: (item) =>
      change(
        (signal) => deleteComment(id, item.id, signal),
        item.parentId ? '回复已删除。' : '评论已删除。',
      ),
  };
  return (
    <section className="activity-comments" aria-labelledby="comments-heading">
      <div className="section-heading">
        <h2 id="comments-heading">
          <MessageSquare size={20} aria-hidden="true" />
          活动评论{data ? ' · ' + data.length : ''}
        </h2>
        {!error && (
          <ActionButton disabled={busy} onClick={reload}>
            刷新评论
          </ActionButton>
        )}
      </div>
      {account ? (
        <Composer controls={controls} />
      ) : (
        <Link to={loginFor(detailPath(id))}>登录后发表评论</Link>
      )}
      {job.error && <p role="alert">{job.error}</p>}
      {notice && <p role="status">{notice}</p>}
      {error ? (
        <QueryNotice failed message={'评论加载失败。' + error} retry={reload} />
      ) : (
        <CommentList items={data} controls={controls} />
      )}
    </section>
  );
}
function CommentList({
  items,
  controls,
}: {
  items?: ActivityComment[];
  controls: Controls;
}) {
  if (!items) return <p>正在读取评论…</p>;
  if (!items.length) return <p>暂无评论。</p>;
  const replies = new Map<string, ActivityComment[]>();
  for (const item of items) {
    if (!item.parentId) continue;
    const group = replies.get(item.parentId) ?? [];
    group.push(item);
    replies.set(item.parentId, group);
  }
  return (
    <ul>
      {items
        .filter((item) => !item.parentId)
        .map((item) => (
          <Thread
            key={item.id}
            item={item}
            replies={replies.get(item.id)}
            controls={controls}
          />
        ))}
    </ul>
  );
}

function CommentCount({ draft }: { draft: string }) {
  const invalid = draft && !validComment(draft);
  return (
    <span className={invalid ? 'field-error' : ''}>
      {Array.from(draft.trim()).length} / 300 字
      {invalid ? ' · 请输入 1～300 字可见文字' : ''}
    </span>
  );
}
