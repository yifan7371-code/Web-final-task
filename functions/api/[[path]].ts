import { findActivity, listActivities } from '../_shared/activities';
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

export const onRequest: PagesFunction<{ DB: D1Database }> = async ({
  request,
  env,
}) => {
  const path = new URL(request.url).pathname;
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
    if (!id) return json({ ok: true, data: await listActivities(env.DB) });
    if (!isActivityId(id)) return missing();
    const activity = await findActivity(env.DB, id);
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
