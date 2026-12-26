// 诊断只服务于测试站的注册、登录和改密失败。每个请求有独立进度，不把身份或请求对象写入日志。
export type AuthStage =
  | 'input'
  | 'binding'
  | 'source_limit'
  | 'session_read'
  | 'user_read'
  | 'credential_limit'
  | 'limit_clear'
  | 'password_write'
  | 'session_write'
  | 'user_id'
  | 'password_select'
  | 'password_verify'
  | 'scrypt_derive'
  | 'scrypt_verify_derive'
  | 'password_salt'
  | 'password_import'
  | 'password_derive'
  | 'session_prepare'
  | 'response_prepare'
  | 'user_prepare'
  | 'account_batch'
  | 'batch_result';

export type MarkStage = (stage: AuthStage) => void;

// 观测标记不授予权限；仅为三个具体的写接口选择固定事件名。
const events = new Map([
  ['POST /api/users', 'signup_failure'],
  ['POST /api/session', 'login_failure'],
  ['PUT /api/me/password', 'password_change_failure'],
]);

function eventName(request: Request, flag?: string) {
  if (flag !== '1' || request.headers.get('X-Campus-Check') !== 'review-a2')
    return;
  const url = new URL(request.url);
  if (
    !/^https:\/\/(?:[a-f0-9]{8}\.)?campus-hub-yf7371-test\.pages\.dev$/.test(
      url.origin,
    )
  )
    return;
  return events.get(request.method + ' ' + url.pathname);
}

// 只与已知片段比较，绝不拼接原文、堆栈、SQL 参数或底层 cause。
const known = [
  [/no such table|no such column|has no column named/i, 'D1_SCHEMA'],
  [
    /too many subrequests|exceeded.*(?:memory|cpu)|cpu time limit|resource limit|memory limit exceeded|out of memory|allocation failed/i,
    'RESOURCE_LIMIT',
  ],
  [/\b(?:sessions\.|into sessions\b)|session_write_failed/i, 'D1_SESSION'],
  [/constraint failed|sqlite_constraint/i, 'D1_CONSTRAINT'],
  [/d1_error|sqlite_error|d1_exec_error|syntax error/i, 'D1_SQL'],
] as const;

function passwordCategory(stage: AuthStage, text: string, error: Error) {
  if (stage === 'password_select' && text === 'invalid_password_record')
    return 'RECORD_FORMAT';
  if (stage === 'password_derive' && /iteration|100,?000/i.test(text))
    return 'KDF_PARAMETERS';
  if (stage !== 'scrypt_derive' && stage !== 'scrypt_verify_derive')
    return runtimeCategory(error);
  // 仅匹配原生错误码和明确语义。无法识别的错误保留未知，不用时长推断原因。
  const code =
    'code' in error && typeof error.code === 'string' ? error.code : '';
  return scryptCategory(text, code) ?? runtimeCategory(error);
}

function scryptCategory(text: string, code: string) {
  if (
    /scrypt_unavailable|scrypt (?:is )?(?:not implemented|not supported|unavailable)|not yet implemented/i.test(
      text,
    ) ||
    code === 'ERR_METHOD_NOT_IMPLEMENTED'
  )
    return 'NOT_SUPPORTED';
  if (
    code === 'ERR_CRYPTO_INVALID_SCRYPT_PARAMS' ||
    /invalid scrypt param|unsupported scrypt param/i.test(text)
  )
    return 'KDF_PARAMETERS';
  if (
    code === 'ERR_CRYPTO_SCRYPT_FAILED' ||
    /scrypt_operation_failed|scrypt failed/i.test(text)
  )
    return 'KDF_OPERATION';
}

function classify(stage: AuthStage, error: unknown) {
  if (stage === 'binding') return 'D1_BINDING';
  if (!(error instanceof Error || error instanceof DOMException))
    return 'UNCLASSIFIED';
  // D1 可能将 SQLite 分类信息放在 cause 里，两层都只能参与匹配。
  const text =
    error.message +
    (error.cause instanceof Error ? ' ' + error.cause.message : '');
  for (const [pattern, category] of known) {
    if (pattern.test(text)) return category;
  }
  return passwordCategory(stage, text, error);
}

function runtimeCategory(error: Error) {
  if (error.name === 'NotSupportedError') return 'NOT_SUPPORTED';
  if (error.name === 'OperationError') return 'OPERATION_ERROR';
  if (error instanceof TypeError) return 'TYPE_ERROR';
  if (error instanceof RangeError) return 'RANGE_ERROR';
  return 'UNCLASSIFIED';
}

export function reportAuthFailure(
  request: Request,
  flag: string | undefined,
  stage: AuthStage,
  error: unknown,
) {
  try {
    const event = eventName(request, flag);
    if (!event) return;
    // 编号由服务端独立生成，不能从客户端指定，也不参与登录或限速判断。
    const reference = crypto.randomUUID();
    const category = classify(stage, error);
    console.warn(
      JSON.stringify({
        event,
        reference,
        stage,
        category,
        status: 503,
      }),
    );
    return reference;
  } catch {
    // 即使观测通道本身失效，也要保留原来的安全响应。
    return;
  }
}
