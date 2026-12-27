import {
  isActivityList,
  isObject,
  isPublicActivity,
  type PublicActivity,
} from '@/types/publicActivity';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function invalidResponse(status: number) {
  return new ApiError(
    status,
    'INVALID_RESPONSE',
    '返回的数据格式异常，请重试。',
  );
}

async function readJson(response: Response): Promise<unknown> {
  if (
    response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !==
    'application/json'
  )
    throw invalidResponse(response.status);
  try {
    return await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) throw invalidResponse(response.status);
    throw error;
  }
}

type ReplyCheck = (status: number, body: Record<string, unknown>) => boolean;
function verifiedBody(status: number, body: unknown, check?: ReplyCheck) {
  if (!isObject(body)) throw invalidResponse(status);
  // 在转成 ApiError 前保留核对 HTTP 状态与错误结构的机会，避免丢失矛盾字段。
  if (check && !check(status, body)) throw invalidResponse(status);
  return body;
}
async function parseResponse<T>(
  response: Response,
  valid: (value: unknown) => value is T,
  check?: ReplyCheck,
): Promise<T> {
  const result = verifiedBody(response.status, await readJson(response), check);
  if (
    !response.ok &&
    result.ok === false &&
    typeof result.code === 'string' &&
    typeof result.error === 'string'
  )
    throw new ApiError(response.status, result.code, result.error);
  if (!response.ok || result.ok !== true || !valid(result.data))
    throw invalidResponse(response.status);
  return result.data;
}

export async function requestJson<T>(
  path: `/api/${string}`,
  valid: (value: unknown) => value is T,
  options: RequestInit = {},
  check?: ReplyCheck,
  onHeaders?: (headers: Headers) => void,
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');
  try {
    const response = await fetch(path, {
      ...options,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
    });
    onHeaders?.(response.headers);
    return await parseResponse(response, valid, check);
  } catch (error) {
    if (options.signal?.aborted || error instanceof ApiError) throw error;
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      '暂时无法连接服务器，请检查网络后重试。',
    );
  }
}

export function getActivities(signal: AbortSignal) {
  return requestJson('/api/activities', isActivityList, { signal });
}

export function getActivity(id: string, signal: AbortSignal) {
  return requestJson(
    `/api/activities/${encodeURIComponent(id)}`,
    (value): value is PublicActivity =>
      isPublicActivity(value) && value.id === id,
    { signal },
  );
}
