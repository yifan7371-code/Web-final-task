import { Link, useParams } from 'react-router-dom';
import { CATEGORY_LABELS } from '@/components/activityPresentation';
import { CoverPicker } from '@/components/CoverPicker';
import { useSession } from '@/context/SessionContext';
import { useStore } from '@/context/StoreContext';
import {
  countActivityEnrollments,
  getOwnedUpcomingActivity,
} from '@/domain/enrollment';
import { isActivityCategory, isActivityId } from '@/domain/validators';
import { useActivityForm } from '@/hooks/useActivityForm';
import type { Activity, StoreSnapshot } from '@/types';
import { NotFoundPage } from './NotFoundPage';

type Editor = ReturnType<typeof useActivityForm>;
type FieldName = Exclude<keyof Editor['draft'], 'category' | 'coverAlt'>;
interface FieldProps {
  editor: Editor;
  name: FieldName;
  label: string;
  placeholder?: string;
  hint?: string;
}

function Field({ editor, name, label, placeholder, hint }: FieldProps) {
  const error = editor.issues[name];
  const numeric = ['capacity', 'waitlistLimit'].includes(name);
  const date = ['startTime', 'endTime'].includes(name);
  const help = error || hint;
  const props = {
    name,
    id: name,
    required: true,
    placeholder,
    value: editor.draft[name],
    'aria-invalid': !!error,
    'aria-describedby': help ? name + '-help' : undefined,
  };
  function update(text: string) {
    editor.change({ [name]: text });
  }
  return (
    <div className="field">
      <label htmlFor={name}>{label}</label>
      {name === 'description' ? (
        <textarea
          {...props}
          rows={3}
          onChange={(event) => update(event.currentTarget.value)}
        />
      ) : (
        <input
          {...props}
          type={date ? 'datetime-local' : 'text'}
          inputMode={numeric ? 'numeric' : undefined}
          onChange={(event) => update(event.currentTarget.value)}
        />
      )}
      {help && (
        <p id={name + '-help'} className={error ? 'field-error' : 'field-help'}>
          {help}
        </p>
      )}
    </div>
  );
}

function Basics({ editor }: { editor: Editor }) {
  return (
    <section
      className="content-section form-panel"
      aria-labelledby="basics-title"
    >
      <h2 id="basics-title">基本信息</h2>
      <Field
        editor={editor}
        name="title"
        label="活动标题"
        placeholder="例如，校园摄影分享会"
      />
      <div className="field-row">
        <div className="field">
          <label htmlFor="category">活动分类</label>
          <select
            id="category"
            value={editor.draft.category}
            onChange={(event) => {
              const category = event.currentTarget.value;
              if (isActivityCategory(category)) editor.change({ category });
            }}
          >
            {Object.entries(CATEGORY_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <Field
          editor={editor}
          name="location"
          label="活动地点"
          placeholder="教学楼、场地或会议室"
        />
      </div>
      <Field
        editor={editor}
        name="description"
        label="活动描述"
        placeholder="介绍活动内容、参加方式和注意事项"
      />
    </section>
  );
}

function TimeAndSeats({
  editor,
  activity,
  snapshot,
}: {
  editor: Editor;
  activity?: Activity;
  snapshot: StoreSnapshot;
}) {
  const enrollmentCount =
    activity && countActivityEnrollments(snapshot, activity.id, 'enrolled');
  const waitingCount =
    activity && countActivityEnrollments(snapshot, activity.id, 'waitlisted');
  return (
    <section
      className="content-section form-panel"
      aria-labelledby="limits-title"
    >
      <h2 id="limits-title">时间与名额</h2>
      <div className="field-row">
        <Field name="startTime" label="开始时间" editor={editor} />
        <Field name="endTime" label="结束时间" editor={editor} />
      </div>
      <div className="field-row">
        <Field
          name="capacity"
          label="报名人数上限"
          editor={editor}
          hint={
            activity ? '当前已报名 ' + enrollmentCount + ' 人' : '至少 1 人'
          }
        />
        <Field
          name="waitlistLimit"
          label="候补人数上限"
          editor={editor}
          hint={
            activity
              ? '当前候补 ' + waitingCount + ' 人，上限可设 1～5 人'
              : '可设 1～5 人'
          }
        />
      </div>
      <p className="field-help">
        开场前 60 分钟关闭候补。此前若有空位，系统会按顺序递补时间不冲突的同学。
      </p>
    </section>
  );
}

function ActivityEditor({
  activity,
  snapshot,
}: {
  activity?: Activity;
  snapshot: StoreSnapshot;
}) {
  const { currentUser } = useSession();
  const editor = useActivityForm(activity);
  const action = activity ? '保存修改' : '发布活动';
  return (
    <div className="page-stack">
      <div className="organizer-heading">
        <h1>{activity ? '编辑活动' : '发布活动'}</h1>
        <p>发起人 {currentUser.name} · 除封面替代文本外，其他信息均需填写。</p>
      </div>
      <form className="activity-editor" onSubmit={editor.submit} noValidate>
        <div className="editor-fields">
          <Basics editor={editor} />
          <TimeAndSeats
            editor={editor}
            activity={activity}
            snapshot={snapshot}
          />
        </div>
        <CoverPicker
          cover={editor.cover}
          onChange={editor.setCover}
          alt={editor.draft.coverAlt}
          onAltChange={(coverAlt) => editor.change({ coverAlt })}
          title={editor.draft.title}
          issue={editor.issues.coverUrl}
        />
        <div className="form-actions">
          {editor.error && (
            <p role="alert" className="field-error" tabIndex={-1}>
              {editor.error}
            </p>
          )}
          {Object.keys(editor.issues).length > 0 && (
            <p role="status" className="field-error">
              请检查标出的信息后再提交。
            </p>
          )}
          <div className="control-group">
            <Link className="page-link" to="/organizer">
              返回发起管理
            </Link>
            <button
              className="button button-primary"
              type="submit"
              disabled={editor.saving || editor.cover.reading}
            >
              {editor.saving ? '保存中…' : action}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

export function ActivityFormPage() {
  const { id } = useParams<'id'>();
  const { snapshot, error } = useStore();
  const { currentUser, now } = useSession();
  if (!snapshot) return <p role="status">{error || '正在读取活动信息…'}</p>;
  if (id === undefined)
    return <ActivityEditor key={currentUser.id} snapshot={snapshot} />;
  if (!isActivityId(id) || !snapshot.activities.some((a) => a.id === id))
    return <NotFoundPage />;
  const owned = getOwnedUpcomingActivity(snapshot, id, currentUser, now);
  if (!owned.ok)
    return (
      <section className="page-stack">
        <h1>无法编辑活动</h1>
        <p role="alert">{owned.error}</p>
        <Link to="/organizer">返回发起管理</Link>
      </section>
    );
  return (
    <ActivityEditor
      key={id + ':' + owned.data.createdAt}
      activity={owned.data}
      snapshot={snapshot}
    />
  );
}
