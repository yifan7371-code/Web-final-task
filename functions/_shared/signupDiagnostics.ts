// 诊断只服务于测试站的注册失败。每个请求有独立进度，不把身份或请求对象写入日志。
export type SignupStage =
  | 'input'
  | 'binding'
  | 'source_limit'
  | 'user_id'
  | 'password_select'
  | 'password_verify'
  | 'scrypt_derive'
  | 'password_salt'
  | 'password_import'
  | 'password_derive'
  | 'session_prepare'
  | 'response_prepare'
  | 'user_prepare'
  | 'account_batch'
  | 'batch_result';

export type MarkStage = (stage: SignupStage) => void;

function enabled(request: Request, flag?: string) {
  const url = new URL(request.url);
  return (
    flag === '1' &&
    /^https:\/\/(?:[a-f0-9]{8}\.)?campus-hub-yf7371-test\.pages\.dev$/.test(
      url.origin,
    ) &&
    request.method === 'POST' &&
    url.pathname === '/api/users' &&
    request.headers.get('X-Campus-Check') === 'review-a2'
  );
}

// 只与已知片段比较，绝不拼接原文、堆栈、SQL 参数或底层 cause。
const known = [
  [/no such table|no such column|has no column named/i, 'D1_SCHEMA'],
  [
    /too many subrequests|exceeded.*(?:memory|cpu)|cpu time limit|resource limit/i,
    'RESOURCE_LIMIT',
  ],
  [/\b(?:sessions\.|into sessions\b)|session_write_failed/i, 'D1_SESSION'],
  [/invalid scrypt params/i, 'KDF_PARAMETERS'],
  [/constraint failed|sqlite_constraint/i, 'D1_CONSTRAINT'],
  [/d1_error|sqlite_error|d1_exec_error|syntax error/i, 'D1_SQL'],
] as const;

function classify(stage: SignupStage, error: unknown) {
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
  if (stage === 'password_derive' && /iteration|100,?000/i.test(text))
    return 'KDF_PARAMETERS';
  return runtimeCategory(error);
}

function runtimeCategory(error: Error) {
  if (error.name === 'NotSupportedError') return 'NOT_SUPPORTED';
  if (error.name === 'OperationError') return 'OPERATION_ERROR';
  if (error instanceof TypeError) return 'TYPE_ERROR';
  if (error instanceof RangeError) return 'RANGE_ERROR';
  return 'UNCLASSIFIED';
}

export function reportSignupFailure(
  request: Request,
  flag: string | undefined,
  stage: SignupStage,
  error: unknown,
) {
  if (!enabled(request, flag)) return;
  try {
    // 编号由服务端独立生成，不能从客户端指定，也不参与登录或限速判断。
    const reference = crypto.randomUUID();
    const category = classify(stage, error);
    console.warn(
      JSON.stringify({
        event: 'signup_failure',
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
