import { useState } from 'react';
import { Link } from 'react-router-dom';
import type {
  CommunitySource,
  Discussion,
  Question,
  QuestionAction,
} from '@/services/activityCommunity';
import { ActionButton } from './RequestControls';
import { Resource, updatedAt, useSubmission } from './CommunityControls';

type DiscussionApi = NonNullable<CommunitySource['discussion']>;
function Editor({
  label,
  pending,
  onSend,
}: {
  label: string;
  pending: boolean;
  onSend: (text: string) => void;
}) {
  const [value, set] = useState('');
  return (
    <form
      className="community-editor"
      onSubmit={(event) => {
        event.preventDefault();
        if (value.trim()) onSend(value.trim());
      }}
    >
      <label>
        {label}
        <textarea
          required
          rows={3}
          value={value}
          disabled={pending}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <ActionButton
        className="button-primary"
        type="submit"
        disabled={pending || !value.trim()}
      >
        提交{label}
      </ActionButton>
    </form>
  );
}

function Thread({
  q,
  canAnswer,
  editable,
  pending,
  submit,
}: {
  q: Question;
  canAnswer: boolean;
  editable: boolean;
  pending: boolean;
  submit: (action: QuestionAction) => void;
}) {
  const [mode, set] = useState<'answer' | 'delete'>();
  return (
    <li>
      <div className="community-byline">
        <strong>{q.author}</strong>
        <span>{updatedAt(q.createdAt)}</span>
      </div>
      <p>{q.body}</p>
      {q.answer && (
        <blockquote>
          <div className="community-byline">
            <strong>发起人答复</strong>
            <span>{updatedAt(q.answer.createdAt)}</span>
          </div>
          <p>{q.answer.body}</p>
        </blockquote>
      )}
      <div className="control-group">
        {canAnswer && (
          <ActionButton
            disabled={pending}
            onClick={() => set(mode === 'answer' ? undefined : 'answer')}
          >
            {mode === 'answer' ? '收起答复' : '答复'}
          </ActionButton>
        )}
        {editable && (
          <ActionButton disabled={pending} onClick={() => set('delete')}>
            删除我的提问
          </ActionButton>
        )}
      </div>
      {mode === 'answer' && canAnswer && (
        <Editor
          label="答复"
          pending={pending}
          onSend={(body) => submit({ type: 'answer', questionId: q.id, body })}
        />
      )}
      {mode === 'delete' && editable && (
        <div role="group" aria-label="确认删除提问" className="control-group">
          <span>确定删除这条提问？</span>
          <ActionButton disabled={pending} onClick={() => set(undefined)}>
            保留
          </ActionButton>
          <ActionButton
            disabled={pending}
            onClick={() => submit({ type: 'delete', questionId: q.id })}
          >
            确认删除
          </ActionButton>
        </div>
      )}
    </li>
  );
}
function Threads({
  initial,
  api,
  viewer,
  id,
}: {
  initial: Discussion;
  api: DiscussionApi;
  viewer: string | null;
  id: string;
}) {
  const [discussion, update] = useState(initial);
  const [submitted, reset] = useState(0);
  const { pending, failed, submit } = useSubmission(api.send, update);
  return (
    <>
      {viewer ? (
        <Editor
          key={submitted}
          label="提问"
          pending={pending}
          onSend={(body) =>
            void submit({ type: 'ask', body }).then((saved) => {
              if (saved) reset((n) => n + 1);
            })
          }
        />
      ) : (
        <Link to={'/login?next=' + encodeURIComponent('/activities/' + id)}>
          登录后提问
        </Link>
      )}
      {failed && <p role="alert">未能确认操作结果，请核对后重试。</p>}
      {!discussion.questions.length && <p>还没有人提问。</p>}
      <ul className="question-list">
        {discussion.questions.map((q) => (
          <Thread
            key={q.id}
            q={q}
            canAnswer={
              Boolean(viewer) && discussion.organizer === true && !q.answer
            }
            editable={Boolean(viewer) && q.mine === true}
            pending={pending}
            submit={submit}
          />
        ))}
      </ul>
    </>
  );
}
export function ActivityQuestions({
  api,
  viewer,
  id,
}: {
  api?: DiscussionApi;
  viewer: string | null;
  id: string;
}) {
  return (
    <section className="community-panel" aria-label="活动问答">
      <h2>活动问答</h2>
      {api ? (
        <Resource name="问答" read={api.list}>
          {(data) => (
            <Threads initial={data} api={api} viewer={viewer} id={id} />
          )}
        </Resource>
      ) : (
        <p>在线提问和发起人答复暂未开放。</p>
      )}
    </section>
  );
}
