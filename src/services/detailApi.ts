import { isActivityId, isNonBlank } from '@/domain/validators';
import { displayTime } from '@/domain/participantWeek';
import { displayedNickname } from '@/types/account';
import { isObject } from '@/types/publicActivity';
import { ApiError, requestJson } from './httpApi';

export interface ActivityComment {
  id: string;
  activityId: string;
  nickname: string;
  content: string;
  createdAt: number;
  isOrganizer: boolean;
  canDelete: boolean;
  canReply?: boolean;
  parentId?: string;
}
export function validComment(text: string) {
  const value = text.trim();
  return (
    Boolean(displayedNickname(value)) &&
    !/[\p{Cs}\u0000]/u.test(value) &&
    Array.from(value).length <= 300
  );
}
function validAuthor(row: Record<string, unknown>) {
  return (
    isNonBlank(row.nickname) &&
    typeof row.isOrganizer === 'boolean' &&
    typeof row.canDelete === 'boolean'
  );
}
function validReplyFields(row: Record<string, unknown>) {
  const size = Object.keys(row).length;
  if (size === 7) return true;
  if (size !== 8) return false;
  if ('canReply' in row) return row.canReply === true && row.canDelete === true;
  return (
    row.isOrganizer === true &&
    isActivityId(row.parentId) &&
    row.parentId !== row.id
  );
}
export function isComment(v: unknown, id: string): v is ActivityComment {
  return (
    isObject(v) &&
    validReplyFields(v) &&
    v.activityId === id &&
    isActivityId(v.id) &&
    displayTime(v.createdAt) &&
    validAuthor(v) &&
    typeof v.content === 'string' &&
    validComment(v.content)
  );
}
function validComments(items: ActivityComment[]) {
  // 同一毫秒的评论可能按编号排序，先收齐原评论再核对回复。
  const roots = new Set(items.filter((c) => !c.parentId).map((c) => c.id));
  return (
    new Set(items.map((c) => c.id)).size === items.length &&
    items.every((c) => !c.parentId || roots.has(c.parentId))
  );
}
function reply(success = 200) {
  return (status: number, body: Record<string, unknown>) =>
    status === success
      ? body.ok === true && Object.keys(body).length === 2
      : status >= 400 &&
        body.ok === false &&
        Object.keys(body).length === 3 &&
        isNonBlank(body.code) &&
        isNonBlank(body.error);
}
function write(
  signal: AbortSignal,
  data: object,
  method = 'POST',
): RequestInit {
  return {
    signal,
    method,
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  };
}
function path(id: string): `/api/activities/${string}` {
  if (!isActivityId(id))
    throw new ApiError(400, 'INVALID_INPUT', '活动编号无效。');
  return `/api/activities/${id}`;
}
export function listComments(id: string, signal: AbortSignal) {
  return requestJson(
    `${path(id)}/comments`,
    (v): v is ActivityComment[] =>
      Array.isArray(v) && v.every((c) => isComment(c, id)) && validComments(v),
    { signal, redirect: 'error' },
    reply(),
  );
}
export function postComment(
  id: string,
  text: string,
  signal: AbortSignal,
  parentId?: string,
) {
  const content = text.trim();
  if (!validComment(content))
    throw new ApiError(400, 'INVALID_INPUT', '请输入 1～300 字的可见评论。');
  if (parentId !== undefined && !isActivityId(parentId))
    throw new ApiError(400, 'INVALID_INPUT', '原评论编号无效。');
  return requestJson(
    `${path(id)}/comments`,
    (v): v is ActivityComment =>
      isComment(v, id) &&
      v.content === content &&
      v.parentId === parentId &&
      v.canDelete,
    write(signal, { content, parentId }),
    reply(201),
  );
}
export function deleteComment(id: string, cid: string, signal: AbortSignal) {
  if (!isActivityId(cid))
    throw new ApiError(400, 'INVALID_INPUT', '评论编号无效。');
  return requestJson(
    `${path(id)}/comments/${cid}`,
    (v): v is { id: string; deleted: true } =>
      isObject(v) &&
      Object.keys(v).length === 2 &&
      v.id === cid &&
      v.deleted === true,
    write(signal, {}, 'DELETE'),
    reply(),
  );
}
export function checkIn(
  id: string,
  enrollmentId: string,
  endTime: number,
  code: string,
  signal: AbortSignal,
) {
  if (!/^[0-9]{6}$/.test(code))
    throw new ApiError(400, 'INVALID_INPUT', '请输入 6 位数字。');
  return requestJson(
    `${path(id)}/checkins`,
    (v): v is { checkedInAt: number } =>
      isObject(v) &&
      Object.keys(v).length === 3 &&
      v.enrollmentId === enrollmentId &&
      displayTime(v.checkedInAt) &&
      v.checkedInAt < endTime &&
      (v.method === 'code' || v.method === 'manual'),
    write(signal, { method: 'code', code }),
    reply(),
  );
}
