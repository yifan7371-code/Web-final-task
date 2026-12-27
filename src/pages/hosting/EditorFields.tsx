import { CATEGORY_LABELS } from '@/components/activityPresentation';
import { venues } from '../discovery/filters';
import type { FormIssue, FormValues } from './editor';
import { Camera, UsersRound } from 'lucide-react';
import type { ReactNode } from 'react';

export type InputProps = {
  form: FormValues;
  issue?: FormIssue;
  patch: (data: Partial<FormValues>) => void;
};
const labels = {
  title: '活动标题',
  category: '活动分类',
  location: '集合地点',
  description: '活动说明',
  startTime: '开始时间',
  endTime: '结束时间',
  capacity: '正式名额',
  waitlistLimit: '候补上限',
};
type Key = keyof typeof labels;
function Field({
  name,
  input,
  children,
}: {
  name: Key;
  input: InputProps;
  children?: ReactNode;
}) {
  const { form, patch, issue } = input;
  const invalid = issue?.field === name;
  const common = {
    name,
    value: form[name],
    required: true,
    'aria-invalid': invalid,
    'aria-describedby': invalid ? 'form-issue' : undefined,
    onChange: (e: { target: { value: string } }) =>
      patch({ [name]: e.target.value }),
  };
  return (
    <label className="field">
      {labels[name]}
      {children}
      <Input name={name} attrs={common} />
      {invalid && (
        <span className="field-error" id="form-issue" role="alert">
          {issue.message}
        </span>
      )}
    </label>
  );
}
function Input({
  name,
  attrs,
}: {
  name: Key;
  attrs: {
    name: string;
    value: string;
    onChange: (e: { target: { value: string } }) => void;
  };
}) {
  switch (name) {
    case 'description':
      return (
        <textarea
          rows={4}
          {...attrs}
          placeholder="介绍流程、集合方式和需要携带的物品"
        />
      );
    case 'category':
      return (
        <select {...attrs}>
          {Object.entries(CATEGORY_LABELS).map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      );
    case 'startTime':
    case 'endTime':
      return <input type="datetime-local" {...attrs} />;
    case 'capacity':
    case 'waitlistLimit':
      return (
        <input
          type="number"
          min="1"
          max={name === 'waitlistLimit' ? 5 : undefined}
          {...attrs}
        />
      );
    case 'location':
      return (
        <input
          {...attrs}
          list="known-venues"
          placeholder="如东区篮球场 2 号场"
        />
      );
    default:
      return <input {...attrs} placeholder="给这场活动取个名字" />;
  }
}
function RuleChoice({
  input,
  editing,
}: {
  input: InputProps;
  editing: boolean;
}) {
  const { form, patch } = input;
  return (
    <fieldset className="signup-choice" disabled={editing}>
      <legend>签到方式</legend>
      <div className="editor-row">
        {[false, true].map((enabled) => (
          <label
            className={form.checkInEnabled === enabled ? 'chosen' : ''}
            key={String(enabled)}
          >
            <input
              type="radio"
              name="checkInEnabled"
              value={String(enabled)}
              checked={form.checkInEnabled === enabled}
              onChange={() => patch({ checkInEnabled: enabled })}
            />
            <span>
              {enabled ? <Camera size={17} /> : <UsersRound size={17} />}{' '}
              {enabled ? '现场扫码签到' : '无需签到'}
            </span>
            <small>
              {enabled
                ? '开场前 30 分钟开放，按到场记录开放反馈'
                : '按正式名单开放反馈，不统计到场率'}
            </small>
          </label>
        ))}
      </div>
      <p className="c-muted">
        {editing ? '签到方式已锁定。' : '发布后不能修改签到方式。'}
      </p>
    </fieldset>
  );
}

export function EditorFields({
  input,
  editing,
}: {
  input: InputProps;
  editing: boolean;
}) {
  return (
    <div className="c-panel c-stack">
      <h2>基本信息</h2>
      <div className="editor-row editor-title">
        <Field input={input} name="title" />
        <Field input={input} name="category" />
      </div>
      <Field input={input} name="location" />
      <datalist id="known-venues">
        {venues.map((v) => (
          <option key={v.name}>{v.name}</option>
        ))}
      </datalist>
      <Field input={input} name="description" />
      <h2>
        时间与名额 <small>北京时间</small>
      </h2>
      <div className="editor-row">
        <Field input={input} name="startTime" />
        <Field input={input} name="endTime" />
      </div>
      <div className="editor-row">
        <Field input={input} name="capacity" />
        <Field input={input} name="waitlistLimit" />
      </div>
      <RuleChoice input={input} editing={editing} />
    </div>
  );
}
