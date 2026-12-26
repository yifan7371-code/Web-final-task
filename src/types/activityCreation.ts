import {
  isActivityCategory,
  isActivityId,
  isNonBlank,
  validateActivityLimits,
} from '../domain/validators';
import { isObject, type PublicActivity } from './publicActivity';
import type { ActivityStatus } from './activity';

export type CreateActivity = Pick<
  PublicActivity,
  | 'title'
  | 'description'
  | 'location'
  | 'category'
  | 'startTime'
  | 'endTime'
  | 'capacity'
  | 'waitlistLimit'
> & { requestId: string; checkInEnabled?: boolean };

export interface CreationReceipt {
  requestId: string;
  operation: 'create';
  activityId: string;
  detailPath: string;
  rev: number;
  checkInEnabled: boolean;
}

export type HostedActivity = Pick<
  PublicActivity,
  'id' | 'title' | 'startTime' | 'location' | 'rev' | 'checkInEnabled'
> & {
  status: ActivityStatus;
};

export const creationFields = [
  'requestId',
  'title',
  'category',
  'description',
  'location',
  'startTime',
  'endTime',
  'capacity',
  'waitlistLimit',
  'checkInEnabled',
] satisfies (keyof CreateActivity)[];

export function isRequestId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 96 && isActivityId(value);
}

export function activityTextField(value: unknown) {
  if (!isNonBlank(value)) return '';
  const content = value.trim().normalize('NFC').replace(/\r\n?/g, '\n');
  // 韩文填充符属于字母，盲文空格 U+2800 属于符号，单看类别会把空白当作正文。
  // 仅判断是否存在可见内容，保留合法文本内部的组合标记和表情连接符。
  if (
    !/[^\p{C}\p{M}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/u.test(
      content,
    ) ||
    /[\p{Cs}\p{Bidi_Control}\u0000]/u.test(content)
  )
    return '';
  return content;
}

function hasCreationFields(input: unknown): input is Record<string, unknown> {
  const allowed: readonly string[] = creationFields;
  return (
    isObject(input) && Object.keys(input).every((key) => allowed.includes(key))
  );
}

function activityText(input: Record<string, unknown>) {
  const title = activityTextField(input.title);
  const description = activityTextField(input.description);
  const location = activityTextField(input.location);
  return title && description && location
    ? { title, description, location }
    : null;
}

// 固定字段顺序和省略选项的含义。时间是否仍可发布由服务端在写入时判断，重放时不能重判旧结果。
export function normalizeCreation(
  input: unknown,
): Required<CreateActivity> | null {
  if (!hasCreationFields(input)) return null;
  const { requestId, category, checkInEnabled = false } = input;
  if (
    !isRequestId(requestId) ||
    !isActivityCategory(category) ||
    typeof checkInEnabled !== 'boolean'
  )
    return null;
  const content = activityText(input);
  const limits = validateActivityLimits(input);
  if (!content || !limits.ok || limits.data.startTime < 0) return null;
  return {
    requestId,
    category,
    ...content,
    ...limits.data,
    checkInEnabled,
  };
}

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function isCreationReceipt(value: unknown): value is CreationReceipt {
  return (
    isObject(value) &&
    Object.keys(value).length === 6 &&
    isRequestId(value.requestId) &&
    value.operation === 'create' &&
    isActivityId(value.activityId) &&
    value.detailPath === '/activities/' + value.activityId &&
    positive(value.rev) &&
    typeof value.checkInEnabled === 'boolean'
  );
}

function validStart(value: unknown) {
  return positive(value) && value <= 8.64e15;
}

function isHosted(value: unknown): value is HostedActivity {
  return (
    isObject(value) &&
    Object.keys(value).length === 7 &&
    isActivityId(value.id) &&
    isNonBlank(value.title) &&
    isNonBlank(value.location) &&
    validStart(value.startTime) &&
    positive(value.rev) &&
    typeof value.checkInEnabled === 'boolean' &&
    (value.status === 'open' || value.status === 'cancelled')
  );
}

export function isHostedList(value: unknown): value is HostedActivity[] {
  return (
    Array.isArray(value) &&
    value.every(isHosted) &&
    new Set(value.map((item) => item.id)).size === value.length
  );
}
