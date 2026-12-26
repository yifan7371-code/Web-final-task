import {
  isCreationReceipt,
  isHostedList,
  isRequestId,
  normalizeCreation,
  type CreateActivity,
  type CreationReceipt,
} from '@/types/activityCreation';
import { ApiError, requestJson } from './httpApi';

// 表单首次确认后生成一次。断网核对和同一次重试都必须保留编号与原始输入。
export const newPublicationId = () => crypto.randomUUID();

export async function createActivity(
  input: CreateActivity,
  signal?: AbortSignal,
) {
  const form = normalizeCreation(input);
  if (!form)
    throw new ApiError(400, 'INVALID_INPUT', '请检查活动信息和请求编号。');
  return requestJson(
    '/api/activities',
    (value): value is CreationReceipt =>
      isCreationReceipt(value) &&
      value.requestId === form.requestId &&
      value.checkInEnabled === form.checkInEnabled,
    {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(form),
    },
  );
}

export async function getCreationReceipt(
  requestId: string,
  signal?: AbortSignal,
) {
  if (!isRequestId(requestId))
    throw new ApiError(400, 'INVALID_INPUT', '请求编号格式无效。');
  return requestJson(
    `/api/activities/requests/${encodeURIComponent(requestId)}`,
    (value): value is CreationReceipt =>
      isCreationReceipt(value) && value.requestId === requestId,
    { signal },
  );
}

export function getHostedActivities(signal: AbortSignal) {
  return requestJson('/api/me/hosted-activities', isHostedList, { signal });
}
