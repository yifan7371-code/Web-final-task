import { isActivityId } from '@/domain/validators';
import { isRequestId } from '@/types/activityCreation';
import {
  coverDigest,
  isCoverReceipt,
  validCoverVersion,
  jpegLimit,
  type CoverReceipt,
} from '@/types/activityCover';
import { ApiError, requestJson } from './httpApi';
import { compressCover } from './compressCover';

export { compressCover };
export interface CoverUpload {
  readonly activityId: string;
  readonly uploadId: string;
  readonly expectedVersion: number;
  readonly jpeg: Blob;
}

// 同一次上传保留这份对象。选择新图或明确确认替换新版本时才生成新编号。
export async function prepareCover(
  activityId: string,
  expectedVersion: number,
  file: File,
): Promise<CoverUpload> {
  const jpeg = await compressCover(file);
  return Object.freeze({
    activityId,
    expectedVersion,
    uploadId: crypto.randomUUID(),
    jpeg,
  });
}

function verify(job: CoverUpload) {
  const { activityId, uploadId, expectedVersion, jpeg } = job;
  if (
    !isActivityId(activityId) ||
    !isRequestId(uploadId) ||
    !validCoverVersion(expectedVersion)
  )
    throw new ApiError(
      400,
      'INVALID_INPUT',
      '请检查活动编号、上传编号和封面版本。',
    );
  if (
    !(jpeg instanceof Blob) ||
    jpeg.type !== 'image/jpeg' ||
    !jpeg.size ||
    jpeg.size > jpegLimit
  )
    throw new ApiError(400, 'INVALID_COVER', '请重新压缩原图。');
  return (value: unknown): value is CoverReceipt =>
    isCoverReceipt(value) &&
    value.activityId === activityId &&
    value.uploadId === uploadId &&
    value.coverVersion === expectedVersion + 1;
}

export async function uploadCover(job: CoverUpload, signal?: AbortSignal) {
  const valid = verify(job);
  return requestJson(`/api/activities/${job.activityId}/cover`, valid, {
    method: 'PUT',
    signal,
    redirect: 'error',
    body: job.jpeg,
    headers: {
      'Content-Type': 'image/jpeg',
      'X-Upload-Id': job.uploadId,
      'X-Cover-Version': String(job.expectedVersion),
    },
  });
}

// 仅发送摘要核对压缩后的实际内容。即使已被替换，历史回执也不能当作最新封面。
export async function getCoverReceipt(job: CoverUpload, signal?: AbortSignal) {
  const valid = verify(job);
  const digest = await coverDigest(await job.jpeg.arrayBuffer());
  return requestJson(
    `/api/activities/${job.activityId}/cover/requests/${job.uploadId}`,
    valid,
    {
      signal,
      redirect: 'error',
      headers: {
        'X-Cover-Version': String(job.expectedVersion),
        'X-Cover-SHA256': digest,
      },
    },
  );
}
