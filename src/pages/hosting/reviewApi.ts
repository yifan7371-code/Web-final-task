import { isActivityId, isTimestamp } from '@/domain/validators';
import { requestJson } from '@/services/httpApi';
import { activityTextField } from '@/types/activityCreation';
import { isObject } from '@/types/publicActivity';

// 02 表 17 的页面侧适配层。公共返回类型交接后只在这里替换校验。
export type Announcement = {
  activityId: string;
  text: string;
  updatedAt: number;
};
export type Photo = {
  photoId: string;
  uploadId: string;
  slot: number;
  url: string;
};
export type Upload = { slot: number; uploadId: string; jpeg: Blob };
export const slots = [1, 2, 3, 4, 5, 6] as const;

function path(id: string) {
  if (!isActivityId(id)) throw new Error('活动编号无效。');
  return `/api/activities/${id}` as const;
}

function validAnnouncement(id: string, v: unknown): v is Announcement {
  return (
    isObject(v) &&
    v.activityId === id &&
    !!activityTextField(v.text) &&
    isTimestamp(v.updatedAt)
  );
}
export function readAnnouncement(id: string, signal: AbortSignal) {
  return requestJson(
    `${path(id)}/announcements`,
    (v): v is Announcement | null => v === null || validAnnouncement(id, v),
    { signal },
  );
}
export function postAnnouncement(
  id: string,
  text: string,
  signal: AbortSignal,
) {
  const body = activityTextField(text);
  if (!body) throw new Error('请填写可见的公告内容。');
  return requestJson(
    `${path(id)}/announcements`,
    (v): v is Announcement => validAnnouncement(id, v) && v.text === body,
    {
      signal,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: body }),
    },
  );
}

function photoPath(id: string, slot: number) {
  if (!slots.some((s) => s === slot)) throw new Error('照片位置超出范围。');
  return `${path(id)}/photos/${slot}` as const;
}
export function isPhoto(id: string, v: unknown): v is Photo {
  if (
    !isObject(v) ||
    typeof v.slot !== 'number' ||
    !slots.some((n) => v.slot === n)
  )
    return false;
  return (
    isActivityId(v.photoId) &&
    isActivityId(v.uploadId) &&
    v.url === photoPath(id, v.slot) + '?v=' + v.photoId
  );
}
export function photoList(id: string, v: unknown): v is Photo[] {
  if (
    !Array.isArray(v) ||
    v.length > slots.length ||
    !v.every((item) => isPhoto(id, item))
  )
    return false;
  return ['slot', 'photoId', 'uploadId'].every(
    (key) => new Set(v.map((p) => p[key as keyof Photo])).size === v.length,
  );
}
export function listPhotos(id: string, signal: AbortSignal) {
  return requestJson(
    `${path(id)}/photos`,
    (v): v is Photo[] => photoList(id, v),
    { signal, redirect: 'error' },
  );
}
export function putPhoto(id: string, upload: Upload, signal: AbortSignal) {
  if (
    !isActivityId(upload.uploadId) ||
    upload.jpeg.type !== 'image/jpeg' ||
    !upload.jpeg.size ||
    upload.jpeg.size > 300 * 1024
  )
    throw new Error('请选择压缩后不超过 300 KiB 的照片。');
  return requestJson(
    photoPath(id, upload.slot),
    (v): v is Photo =>
      isPhoto(id, v) &&
      v.slot === upload.slot &&
      v.uploadId === upload.uploadId,
    {
      signal,
      redirect: 'error',
      method: 'PUT',
      headers: {
        'Content-Type': 'image/jpeg',
        'X-Upload-Id': upload.uploadId,
        'If-None-Match': '*',
      },
      body: upload.jpeg,
    },
  );
}

export async function removePhoto(
  id: string,
  photo: Photo,
  signal: AbortSignal,
) {
  if (!isPhoto(id, photo)) throw new Error('照片已变化，请刷新相册。');
  await requestJson(
    photoPath(id, photo.slot),
    (v): v is { photoId: string; deleted: true } =>
      isObject(v) && v.photoId === photo.photoId && v.deleted === true,
    {
      signal,
      method: 'DELETE',
      redirect: 'error',
      headers: { 'X-Photo-Id': photo.photoId },
    },
  );
}
