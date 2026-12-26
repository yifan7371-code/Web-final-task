import { isObject } from '../../src/types/publicActivity';

export class AuthError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function unauthorized(): never {
  throw new AuthError(401, 'LOGIN_REQUIRED', '登录状态已失效，请重新登录。');
}

export function invalid(message = '请检查提交的资料。'): never {
  throw new AuthError(400, 'INVALID_INPUT', message);
}

function secureOrigin(url: URL) {
  return (
    url.protocol === 'https:' ||
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  );
}

export function requireOrigin(request: Request) {
  const url = new URL(request.url);
  const site = request.headers.get('Sec-Fetch-Site');
  if (
    !secureOrigin(url) ||
    request.headers.get('Origin') !== url.origin ||
    (site && site !== 'same-origin')
  )
    throw new AuthError(403, 'ORIGIN_DENIED', '请从本站页面提交。');
}

export async function readFields(
  request: Request,
  allowed: string[],
): Promise<Record<string, unknown>> {
  requireOrigin(request);
  // 注销保持空 DELETE。退出报名需要严格校验 JSON 中的原报名及入队请求。
  if (request.method === 'DELETE' && allowed.length === 0) {
    if (!request.body) return {};
    return parseFields(request, []);
  }
  const mime = request.headers
    .get('Content-Type')
    ?.split(';')[0]
    .trim()
    .toLowerCase();
  if (mime !== 'application/json')
    throw new AuthError(415, 'JSON_REQUIRED', '请使用 JSON 提交。');
  return parseFields(request, allowed);
}

async function parseFields(
  request: Request,
  allowed: string[],
): Promise<Record<string, unknown>> {
  const reader = request.body?.getReader();
  if (!reader) return invalid();
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
  let source = '';
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > 4096) return invalid();
      source += decoder.decode(part.value, { stream: true });
    }
    if (request.method === 'DELETE' && size === 0) return {};
    const input: unknown = JSON.parse(source + decoder.decode());
    return checked(input, allowed);
  } catch {
    return invalid();
  }
}

function checked(input: unknown, allowed: string[]) {
  if (!isObject(input) || Object.keys(input).some((k) => !allowed.includes(k)))
    return invalid();
  return input;
}

export function authJson(data: unknown, cookie?: string, status = 200) {
  const headers = new Headers({
    'Cache-Control': 'private, no-store',
    Vary: 'Cookie',
  });
  if (cookie) headers.set('Set-Cookie', cookie);
  return Response.json({ ok: true, data }, { status, headers });
}
