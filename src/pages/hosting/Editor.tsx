import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Dialog } from '@/components/campus/Dialog';
import { timeRange, useJob } from '@/components/campus/helpers';
import type { PublicActivity } from '@/types/publicActivity';
import {
  confirmManagement,
  submitManagement,
  type ManagementDraft,
} from '@/services/organizerApi';
import type { EditFields } from '@/types/organizer';
import type { CreateActivity } from '@/types/activityCreation';
import { CoverPicker, type Selection } from './Cover';
import { EditorFields } from './EditorFields';
import {
  buildEdit,
  changes,
  createInput,
  initialForm,
  publish,
  validateForm,
  type FormIssue,
  type FormValues,
} from './editor';
import { managePath, readManagement } from './Management';
import { getRoster } from '@/services/organizerApi';
import { Published, type Completion } from './Share';

type Request =
  | { kind: 'publish'; input: Required<CreateActivity> }
  | { kind: 'edit'; draft: ManagementDraft };
type Outcome =
  | { state: 'saved'; id: string }
  | { state: 'pending' }
  | { state: 'conflict'; message: string };
async function save(
  request: Request,
  signal: AbortSignal,
  check: boolean,
): Promise<Outcome> {
  if (request.kind === 'publish') {
    const receipt = await publish(request.input, signal, check);
    return receipt
      ? { state: 'saved', id: receipt.activityId }
      : { state: 'pending' };
  }
  const result = await (check ? confirmManagement : submitManagement)(
    request.draft,
    signal,
  );
  return result.state === 'saved'
    ? { state: 'saved', id: result.result.activityId }
    : result;
}

function EditPreview({
  before,
  after,
  cover,
  confirm,
  close,
}: {
  before: PublicActivity;
  after: EditFields;
  cover: boolean;
  confirm: () => void;
  close: () => void;
}) {
  const patch = changes(before, after);
  const rescheduled = Boolean(patch.startTime || patch.endTime);
  const moved = rescheduled || Boolean(patch.location);
  return (
    <Dialog title="确认活动变更" close={close}>
      <div className="c-stack">
        <div className="change-before">
          <h3>原安排 · 版本 {before.rev}</h3>
          <p>{before.title}</p>
          <p>{timeRange(before)}</p>
          <p>{before.location}</p>
          <p>
            名额 {before.capacity} · 候补上限 {before.waitlistLimit}
          </p>
        </div>
        <div className="change-after">
          <h3>新安排</h3>
          <p>{after.title}</p>
          <p>{timeRange(after)}</p>
          <p>{after.location}</p>
          <p>
            名额 {after.capacity} · 候补上限 {after.waitlistLimit}
          </p>
        </div>
        {cover && <p>同时更新活动封面。</p>}
        {moved ? (
          <p>
            预计通知 {before.enrolled + before.waitlisted} 人，含{' '}
            {before.enrolled} 位正式报名者和 {before.waitlisted} 位候补者。
            {rescheduled &&
              before.checkInEnabled &&
              before.enrolled > 0 &&
              '改期前将核对签到记录，有效签到未处理时不能改期。'}
          </p>
        ) : (
          <p>时间与地点未改变，不发送改期通知。</p>
        )}
        <div className="c-flow">
          <button className="c-btn" onClick={close}>
            继续编辑
          </button>
          <button className="c-btn solid" onClick={confirm}>
            确认保存
          </button>
        </div>
      </div>
    </Dialog>
  );
}

// 只在改时间且已有正式报名时读取登记。版本冲突仍由写接口最终仲裁。
async function checkReschedule(
  request: Request,
  source: PublicActivity | undefined,
  signal: AbortSignal,
) {
  if (request.kind !== 'edit' || !source?.checkInEnabled || !source.enrolled)
    return;
  const { cmd } = request.draft;
  if (cmd.operation !== 'edit' || (!cmd.startTime && !cmd.endTime)) return;
  const roster = await getRoster(source.id, signal);
  if (
    roster.entries.some(
      (row) => row.status === 'enrolled' && row.checkedInAt != null,
    )
  )
    throw new Error(
      '本场已有有效签到，不能直接改期。请先核对现场名单并处理误签。',
    );
}

function useSubmission(source?: PublicActivity) {
  const [selection, pick] = useState<Selection>();
  const [done, complete] = useState<Completion>();
  const [pending, hold] = useState<Request>();
  const [conflict, markConflict] = useState(false);
  const job = useJob();
  function finish(id: string) {
    const cover = selection?.jpeg
      ? {
          activityId: id,
          uploadId: crypto.randomUUID(),
          expectedVersion: source?.coverVersion ?? 0,
          jpeg: selection.jpeg,
        }
      : undefined;
    complete({ id, created: !source, cover });
  }
  function send(request: Request, check = false) {
    void job.run(async (signal) => {
      if (!check && !pending) await checkReschedule(request, source, signal);
      const result = await save(request, signal, check);
      signal.throwIfAborted();
      hold(result.state === 'pending' ? request : undefined);
      if (result.state === 'saved') finish(result.id);
      if (result.state === 'conflict') {
        markConflict(true);
        job.setError(result.message);
      }
    });
  }
  function submit(fields: EditFields, checkInEnabled: boolean) {
    if (!source)
      return send({
        kind: 'publish',
        input: createInput(fields, checkInEnabled),
      });
    const draft = buildEdit(source, fields);
    if (draft) return send({ kind: 'edit', draft });
    if (selection?.jpeg) finish(source.id);
  }
  return {
    locked:
      job.busy ||
      !!pending ||
      conflict ||
      Boolean(selection && !selection.jpeg),
    job,
    selection,
    pick,
    done,
    submit,
    pending,
    send,
    conflict,
    markConflict,
  };
}

function EditActions({
  api,
  rebase,
  editing,
}: {
  api: ReturnType<typeof useSubmission>;
  rebase: () => void;
  editing: boolean;
}) {
  const { job, pending, send, conflict, selection } = api;
  if (pending)
    return (
      <div className="c-stack">
        <p role="status">
          结果待确认。原操作已保留，请先核对，仍未查到时可用同一编号重试。
        </p>
        <button
          type="button"
          className="c-btn"
          onClick={() => send(pending, true)}
          disabled={job.busy}
        >
          核对上次操作
        </button>
        <button
          type="button"
          className="c-btn"
          onClick={() => send(pending)}
          disabled={job.busy}
        >
          按原编号重试
        </button>
      </div>
    );
  if (conflict)
    return (
      <button
        type="button"
        className="c-btn"
        disabled={job.busy}
        onClick={rebase}
      >
        读取最新版本，保留我的修改
      </button>
    );
  return (
    <button
      type="submit"
      className="c-btn solid"
      disabled={job.busy || Boolean(selection && !selection.jpeg)}
    >
      {job.busy ? '正在保存…' : editing ? '预览变更' : '确认发布'}
    </button>
  );
}

// 更新基线时只重放本人动过的字段。未动的值采用其他设备刚保存的新版本。
export function rebaseForm(
  current: FormValues,
  base: PublicActivity,
  latest: PublicActivity,
) {
  const old = initialForm(base);
  const own = Object.entries(current).filter(
    ([key, value]) => old[key as keyof FormValues] !== value,
  );
  return {
    ...initialForm(latest),
    ...Object.fromEntries(own),
    checkInEnabled: latest.checkInEnabled,
  };
}
export function Editor({ original }: { original?: PublicActivity }) {
  const [source, setSource] = useState(original);
  const [form, setForm] = useState(() => initialForm(original));
  const [issue, setIssue] = useState<FormIssue>();
  const [preview, setPreview] = useState<EditFields>();
  const api = useSubmission(source);
  const { job, selection, pick, done, submit } = api;
  const ref = useRef<HTMLFormElement>(null);
  function patch(data: Partial<FormValues>) {
    setForm((prev) => ({ ...prev, ...data }));
    setIssue(undefined);
    job.setError('');
  }
  function rebase() {
    if (!source) return;
    void job.run(async (signal) => {
      const { activity } = await readManagement(source.id, signal);
      setForm(rebaseForm(form, source, activity));
      setSource(activity);
      api.markConflict(false);
    });
  }
  function prepare(event: FormEvent) {
    event.preventDefault();
    if (api.locked || preview) return;
    const result = validateForm(form, source);
    if ('issue' in result) {
      setIssue(result.issue);
      const control = ref.current?.elements.namedItem(result.issue.field);
      if (control instanceof HTMLElement) control.focus();
      return;
    }
    if (!source) return submit(result.fields, form.checkInEnabled);
    if (!selection && !Object.keys(changes(source, result.fields)).length)
      return job.setError('内容尚未改变，不会重复保存。');
    setPreview(result.fields);
  }
  if (done) return <Published done={done} />;
  if (source?.status === 'cancelled')
    return <p role="alert">活动已取消，不能编辑。</p>;
  return (
    <div className="c-stack">
      <Link
        className="c-text back-link"
        to={source ? managePath(source.id) : '/organizer'}
      >
        <ArrowLeft size={16} />
        返回管理
      </Link>
      <h1>{source ? '编辑活动' : '发布活动'}</h1>
      <form
        className="host-editor c-stack"
        ref={ref}
        onSubmit={prepare}
        noValidate
      >
        <fieldset
          className="editor-layout"
          disabled={job.busy || !!api.pending}
        >
          <EditorFields input={{ form, patch, issue }} editing={!!source} />
          <CoverPicker
            category={form.category}
            source={source}
            selection={selection}
            onChange={pick}
          />
        </fieldset>
        <div className="editor-submit c-panel c-row">
          {job.error ? (
            <p role="alert">{job.error}</p>
          ) : (
            <p className="c-muted">
              发布前请核对时间与地点，只使用获授权的照片。
            </p>
          )}
          <EditActions api={api} editing={!!source} rebase={rebase} />
        </div>
      </form>
      {source && preview && (
        <EditPreview
          before={source}
          after={preview}
          cover={!!selection}
          close={() => setPreview(undefined)}
          confirm={() => {
            setPreview(undefined);
            submit(preview, source.checkInEnabled);
          }}
        />
      )}
    </div>
  );
}
