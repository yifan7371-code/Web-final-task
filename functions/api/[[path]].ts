import { meRoute } from '../_shared/meHttp';
import { commentsRoute } from '../_shared/commentsHttp';
import { checkinRoute } from '../_shared/checkinHttp';
import { toPublic } from '../_shared/activities';
import { enrollmentRoute } from '../_shared/enrollmentHttp';
import { organizerRoute } from '../_shared/organizerHttp';
import { withCurrentState } from '../_shared/enrollmentStore';
import { accountRoute } from '../_shared/accounts';
import { creationRoute } from '../_shared/activityCreation';
import { coverRoute } from '../_shared/activityCover';
import { currentSession } from '../_shared/sessions';
import { isActivityId } from '../../src/domain/validators';
import type { HttpResult } from '../../src/types/publicActivity';

function json(body: HttpResult<unknown>, status = 200, allow = 'GET') {
  const headers = new Headers({ 'Cache-Control': 'no-store' });
  if (status === 405) headers.set('Allow', allow);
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
  // 固定的 /activities/requests/:key 优先。合法发布编号也可能叫 roster 或 cancel，
  // 不能把 requests 误当成一场活动的编号，导致原发布回执查不到。
  const creation = await creationRoute(env.DB, request, path);
  if (creation) return creation;
  for (const route of [meRoute, commentsRoute, checkinRoute]) {
    const response = await route(env.DB, request, path);
    if (response) return response;
  }
  const management = await organizerRoute(env.DB, request, path);
  if (management) return management;
  const enrollment = await enrollmentRoute(env.DB, request, path);
  if (enrollment) return enrollment;
  const cover = await coverRoute(env.DB, request, path);
  if (cover) return cover;
  return publicQuery(request, env.DB, path);
};

async function publicQuery(request: Request, db: D1Database, path: string) {
  const route = /^\/api\/activities(?:\/([^/]+))?\/?$/.exec(path);
  if (!route)
    return json(
      { ok: false, code: 'API_NOT_FOUND', error: '接口不存在。' },
      404,
    );
  if (request.method !== 'GET')
    return json(
      { ok: false, code: 'METHOD_NOT_ALLOWED', error: '该操作暂未开放。' },
      405,
      route[1] ? 'GET, PATCH' : 'GET, POST',
    );

  const id = route[1];
  try {
    const session = await currentSession(db, request);
    if (id && !isActivityId(id)) return missing();
    const actor = session?.account.id ?? null;
    return await withCurrentState(db, session, null, (state) => {
      if (!id)
        return json({
          ok: true,
          data: state.activities.map((a) => toPublic(state, a, actor)),
        });
      const activity = state.activities.find((a) => a.id === id);
      return activity
        ? json({ ok: true, data: toPublic(state, activity, actor) })
        : missing();
    });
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
}
