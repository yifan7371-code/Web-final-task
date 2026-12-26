import { isActivityId } from '../domain/validators';

export const originalLimit = 8 * 1024 * 1024;
export const jpegLimit = 120 * 1024;
export const coverEdge = 960;
export const coverPixels = 960 * 960;

export interface CoverReceipt {
  activityId: string;
  uploadId: string;
  coverVersion: number;
  coverUrl: string;
}

export function coverPath(id: string, version: number) {
  return '/api/activities/' + id + '/cover?v=' + version;
}

export function validCoverVersion(n: unknown): n is number {
  return (
    typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n < 2147483647
  );
}

export function isCoverReceipt(value: unknown): value is CoverReceipt {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<CoverReceipt>;
  return (
    isActivityId(row.activityId) &&
    isActivityId(row.uploadId) &&
    validCoverVersion(row.coverVersion) &&
    row.coverVersion > 0 &&
    row.coverUrl === coverPath(row.activityId, row.coverVersion)
  );
}

// 上传和核对都针对同一份压缩后的实际字节，不依赖文件名或客户端声明的摘要。
export async function coverDigest(bytes: ArrayBuffer) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}
