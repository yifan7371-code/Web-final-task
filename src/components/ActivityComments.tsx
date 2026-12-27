import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageSquare, Trash2 } from 'lucide-react';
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

function CommentRow({
  item,
  busy,
  remove,
}: {
  item: ActivityComment;
  busy: boolean;
  remove: () => void;
}) {
  const [confirm, set] = useState(false);
  const { account } = useAccount();
  return (
    <li>
      <div className="comment-meta">
        <strong>{item.nickname}</strong>
        {item.isOrganizer && <span className="status-label">发起人</span>}
        <time dateTime={new Date(item.createdAt).toISOString()}>
          {stamp(item.createdAt)}
        </time>
        {account && item.canDelete && (
          <button
            className="comment-delete"
            disabled={busy}
            onClick={() => set(true)}
          >
            <Trash2 size={15} aria-hidden="true" />
            删除评论
          </button>
        )}
      </div>
      <p>{item.content}</p>
      {confirm && (
        <div role="group" aria-label="确认删除评论" className="control-group">
          <span>确定删除这条评论？</span>
          <ActionButton disabled={busy} onClick={() => set(false)}>
            保留
          </ActionButton>
          <ActionButton
            disabled={busy}
            onClick={() => {
              set(false);
              remove();
            }}
          >
            确认删除
          </ActionButton>
        </div>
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
  const [draft, set] = useState('');
  const [notice, show] = useState('');
  const busy = job.busy || loading;

  function change(cid?: string) {
    if (busy) return;
    void job.run(async (signal) => {
      show('');
      try {
        if (cid) await deleteComment(id, cid, signal);
        else await postComment(id, draft, signal);
        signal.throwIfAborted();
        if (!cid) set('');
        show(cid ? '评论已删除。' : '评论已发表。');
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
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (validComment(draft)) change();
          }}
        >
          <label>
            发表评论
            <textarea
              rows={3}
              value={draft}
              disabled={job.busy}
              placeholder="讨论集合地点、活动安排或注意事项"
              onChange={(e) => set(e.target.value)}
            />
          </label>
          <div className="section-heading">
            <CommentCount draft={draft} />
            <ActionButton
              type="submit"
              className="button-primary"
              disabled={busy || !validComment(draft)}
            >
              发表
            </ActionButton>
          </div>
        </form>
      ) : (
        <Link to={loginFor(detailPath(id))}>登录后发表评论</Link>
      )}
      {job.error && <p role="alert">{job.error}</p>}
      {notice && <p role="status">{notice}</p>}
      {error ? (
        <QueryNotice failed message={'评论加载失败。' + error} retry={reload} />
      ) : (
        <CommentList items={data} busy={busy} remove={change} />
      )}
    </section>
  );
}
function CommentList({
  items,
  busy,
  remove,
}: {
  items?: ActivityComment[];
  busy: boolean;
  remove: (id: string) => void;
}) {
  if (!items) return <p>正在读取评论…</p>;
  if (!items.length) return <p>暂无评论。</p>;
  return (
    <ul>
      {items.map((item) => (
        <CommentRow
          key={item.id}
          item={item}
          busy={busy}
          remove={() => remove(item.id)}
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
