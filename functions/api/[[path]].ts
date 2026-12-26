import { findActivity, listActivities } from '../_shared/activities';
import { accountRoute } from '../_shared/accounts';
import { currentSession } from '../_shared/sessions';
import { isActivityId } from '../../src/domain/validators';
import type { HttpResult } from '../../src/types/publicActivity';

function json(body: HttpResult<unknown>, status = 200) {
  const headers = new Headers({ 'Cache-Control': 'no-store' });
  if (status === 405) headers.set('Allow', 'GET');
  return Response.json(body, { status, headers });
}

function missing() {
  return json(
    {
      ok: false,
      code: 'ACTIVITY_NOT_FOUND',
      error: '未找到这场活动，请检查链接。',
    },
    404,
  );
}

export const onRequest: PagesFunction<{
  DB: D1Database;
  A2_SIGNUP_DIAGNOSTICS?: string;
}> = async ({ request, env }) => {
  const path = new URL(request.url).pathname;
  const accountResponse = await accountRoute(
    env.DB,
    request,
    path,
    env.A2_SIGNUP_DIAGNOSTICS,
  );
  if (accountResponse) return accountResponse;
  const route = /^\/api\/activities(?:\/([^/]+))?\/?$/.exec(path);
  if (!route)
    return json(
      { ok: false, code: 'API_NOT_FOUND', error: '接口不存在。' },
      404,
    );
  if (request.method !== 'GET')
    return json(
      { ok: false, code: 'METHOD_NOT_ALLOWED', error: '暂时只支持查询活动。' },
      405,
    );

  const id = route[1];
  try {
    const session = await currentSession(env.DB, request);
    const eligibility = session ? 'AUTHENTICATED' : 'LOGIN_REQUIRED';
    if (!id)
      return json({
        ok: true,
        data: await listActivities(env.DB, eligibility),
      });
    if (!isActivityId(id)) return missing();
    const activity = await findActivity(env.DB, id, eligibility);
    return activity ? json({ ok: true, data: activity }) : missing();
  } catch {
    return json(
      {
        ok: false,
        code: 'SERVICE_UNAVAILABLE',
        error: '暂时无法读取活动，请稍后重试。',
      },
      503,
    );
  }
};
