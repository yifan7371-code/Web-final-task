import { fieldTime } from '@/components/campus/helpers';
import {
  activityTextField,
  type CreateActivity,
  type CreationReceipt,
} from '@/types/activityCreation';
import { validateActivityLimits } from '@/domain/validators';
import type { PublicActivity } from '@/types/publicActivity';
import type { EditFields } from '@/types/organizer';
import {
  createActivity,
  getCreationReceipt,
  newPublicationId,
} from '@/services/activityCreationApi';
import { ApiError } from '@/services/httpApi';
import { uncertain } from '@/components/campus/helpers';
import { prepareEdit, type ManagementDraft } from '@/services/organizerApi';

export function initialForm(a?: PublicActivity) {
  if (!a)
    return {
      title: '',
      description: '',
      category: 'sports' as const,
      location: '',
      capacity: '10',
      waitlistLimit: '3',
      startTime: '',
      endTime: '',
      checkInEnabled: false,
    };
  return {
    title: a.title,
    description: a.description,
    category: a.category,
    location: a.location,
    capacity: String(a.capacity),
    waitlistLimit: String(a.waitlistLimit),
    startTime: fieldTime(a.startTime),
    endTime: fieldTime(a.endTime),
    checkInEnabled: a.checkInEnabled ?? false,
  };
}
export type FormValues = ReturnType<typeof initialForm>;
export type FormIssue = { field: keyof FormValues; message: string };

// datetime-local 不带时区。保持未修改时间的秒和毫秒，避免改地点时误发改期提醒。
function parseTime(value: string, previous?: number) {
  if (previous && fieldTime(previous) === value) return previous;
  return Date.parse(value + ':00+08:00');
}
function limitIssue(
  fields: EditFields,
  before?: PublicActivity,
): FormIssue | undefined {
  const limits = validateActivityLimits(fields);
  if (!limits.ok) {
    if (!Number.isSafeInteger(fields.startTime))
      return { field: 'startTime', message: '请选择开始时间。' };
    if (
      !Number.isSafeInteger(fields.endTime) ||
      fields.endTime <= fields.startTime
    )
      return { field: 'endTime', message: limits.error };
    return {
      field: limits.error.includes('候补') ? 'waitlistLimit' : 'capacity',
      message: limits.error,
    };
  }
  if (before && fields.capacity < before.enrolled)
    return {
      field: 'capacity',
      message: '正式名额不能少于已报名的 ' + before.enrolled + ' 人。',
    };
  if (before && fields.waitlistLimit < before.waitlisted)
    return {
      field: 'waitlistLimit',
      message: '不能少于当前候补的 ' + before.waitlisted + ' 人。',
    };
}

export function validateForm(
  f: FormValues,
  before?: PublicActivity,
): { issue: FormIssue } | { fields: EditFields } {
  const fields: EditFields = {
    title: activityTextField(f.title),
    category: f.category,
    description: activityTextField(f.description),
    location: activityTextField(f.location),
    startTime: parseTime(f.startTime, before?.startTime),
    endTime: parseTime(f.endTime, before?.endTime),
    capacity: Number(f.capacity),
    waitlistLimit: Number(f.waitlistLimit),
  };
  for (const [key, label] of [
    ['title', '活动标题'],
    ['location', '集合地点'],
    ['description', '活动说明'],
  ] as const) {
    if (!fields[key])
      return { issue: { field: key, message: '请填写可见的' + label + '。' } };
  }
  const issue = limitIssue(fields, before);
  return issue ? { issue } : { fields };
}

export function changes(
  before: PublicActivity,
  after: EditFields,
): Partial<EditFields> {
  return Object.fromEntries(
    Object.entries(after).filter(
      ([key, v]) => before[key as keyof EditFields] !== v,
    ),
  );
}
export function buildEdit(
  before: PublicActivity,
  fields: EditFields,
): ManagementDraft | null {
  const patch = changes(before, fields);
  return Object.keys(patch).length ? prepareEdit(before, patch) : null;
}
export function createInput(
  fields: EditFields,
  checkInEnabled: boolean,
): Required<CreateActivity> {
  return { ...fields, checkInEnabled, requestId: newPublicationId() };
}
async function inspectCreation(
  input: Required<CreateActivity>,
  signal: AbortSignal,
) {
  try {
    const receipt = await getCreationReceipt(input.requestId, signal);
    if (receipt.checkInEnabled !== input.checkInEnabled)
      throw new Error('回执签到方式不一致，请先到发起管理核对。');
    return receipt;
  } catch (e) {
    signal.throwIfAborted();
    if (
      uncertain(e) ||
      (e instanceof ApiError && e.code === 'REQUEST_NOT_FOUND')
    )
      return null;
    throw e;
  }
}

export async function publish(
  input: Required<CreateActivity>,
  signal: AbortSignal,
  check = false,
): Promise<CreationReceipt | null> {
  if (check) return inspectCreation(input, signal);
  try {
    return await createActivity(input, signal);
  } catch (error) {
    signal.throwIfAborted();
    if (!uncertain(error)) throw error;
    return inspectCreation(input, signal);
  }
}
