import { randomUUID } from 'node:crypto';

export const local = 'http://127.0.0.1:8791';
export function testOrigin(origin) {
  return (
    /^https:\/\/(?:[a-f0-9]{8}\.)?campus-hub-yf7371-test\.pages\.dev$/.test(
      origin,
    ) && new URL(origin).origin === origin
  );
}

export function sample() {
  return {
    username: 'qa_' + randomUUID().replaceAll('-', '').slice(0, 13),
    nickname: '试用同学',
    password: ' ' + randomUUID() + ' ',
  };
}

export function check(condition) {
  if (!condition) throw new Error('检查未通过');
}

// 仅在内存里模拟不同设备。禁止打印请求头、请求数据或完整响应。
export function device(origin, tag = 'review-a2') {
  const online = origin !== local;
  check(!online || testOrigin(origin));
  let cookie = '';
  return async function send(method, path, expected, data, override = {}) {
    const headers = { Origin: origin, ...override };
    if (cookie) headers.Cookie = cookie;
    const binary = data instanceof Uint8Array;
    if (data)
      headers['Content-Type'] = binary
        ? (override['Content-Type'] ?? 'image/jpeg')
        : 'application/json';
    if (online) headers['X-Campus-Check'] = tag;
    const started = performance.now();
    const response = await fetch(origin + '/api/' + path, {
      method,
      redirect: 'error',
      headers,
      body: binary ? data : data && JSON.stringify(data),
      signal: AbortSignal.timeout(20000),
    });
    // 只展示服务端生成且形状符合要求的诊断关联号，不展开响应头或异常对象。
    const ref = response.headers.get('X-Campus-Reference');
    if (
      online &&
      response.status === 503 &&
      ref &&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(ref)
    )
      console.log('account_failure reference', ref);
    if (online)
      console.log(
        new Date().toISOString(),
        method,
        path
          .replace(/^activities\/requests\/.+$/, 'activities/requests/:key')
          .replace(
            /^activities\/[^/]+\/enrollments.*$/,
            'activities/:id/enrollments',
          )
          .replace(/^activities\/[^/]+\/cover.*$/, 'activities/:id/cover')
          .replace(
            /^activities\/[^/]+\/(management|roster|cancel).*$/,
            'activities/:id/$1',
          )
          .replace(/^activities\/[^/]+$/, 'activities/:id'),
        response.status,
        Math.round(performance.now() - started),
        'ms elapsed',
      );
    // 即使预期成功也先核验失败契约，防止状态不符提前退出而漏掉错误会话或敏感内容。
    if (response.status === 503) check(!response.headers.has('set-cookie'));
    const cache = response.headers
      .get('cache-control')
      ?.split(',')
      .map((v) => v.trim().toLowerCase());
    check(cache?.includes('no-store'));
    const result = await response.json();
    check(result.ok === response.ok);
    if (response.status === 503) {
      const cover = /^activities\/[^/]+\/cover/.test(path);
      const enrollment = /^activities\/[^/]+\/enrollments/.test(path);
      const management =
        /^activities\/[^/]+\/(management|roster|cancel)/.test(path) ||
        (method === 'PATCH' && /^activities\/[^/]+$/.test(path));
      const activity =
        path === 'activities' ||
        path.startsWith('activities/requests/') ||
        path === 'me/hosted-activities';
      check(
        cache.includes('private') &&
          result.ok === false &&
          Object.keys(result).sort().join() === 'code,error,ok' &&
          result.code ===
            (management
              ? 'MANAGEMENT_UNAVAILABLE'
              : enrollment
                ? 'ENROLLMENT_UNAVAILABLE'
                : cover
                  ? 'COVER_UNAVAILABLE'
                  : activity
                    ? 'ACTIVITY_UNAVAILABLE'
                    : 'ACCOUNT_UNAVAILABLE') &&
          result.error ===
            (management
              ? '暂时无法确认活动信息，请重试查询。'
              : enrollment
                ? '操作结果待确认，请用原编号核对。'
                : cover
                  ? '暂时无法确认封面，请用原文件和上传编号核对。'
                  : activity
                    ? '暂时无法确认活动数据，请稍后用原请求编号核对。'
                    : '暂时无法处理账号请求，请稍后重试。'),
      );
    }
    if (![expected].flat().includes(response.status))
      throw new Error(
        method +
          ' ' +
          path
            .replace(
              /^activities\/[^/]+\/(management|roster|cancel).*$/,
              'activities/:id/$1',
            )
            .replace(
              /^activities\/[^/]+\/enrollments.*$/,
              'activities/:id/enrollments',
            ) +
          ' HTTP ' +
          response.status,
      );
    const set = response.headers.get('set-cookie');
    if (set) {
      check(
        set.includes('HttpOnly') &&
          set.includes('SameSite=Lax') &&
          set.includes('Max-Age='),
      );
      if (online) check(set.startsWith('__Host-') && set.includes('; Secure'));
      cookie = set.split(';')[0];
    }
    // 只在内存中比对输入错误的具体提示，日志仍只记录路径和状态。
    return {
      status: response.status,
      data: result.data,
      code: result.code,
      inputError: result.code === 'INVALID_INPUT' ? result.error : undefined,
    };
  };
}

export async function review(origin) {
  const first = device(origin);
  const second = device(origin);
  const outsider = device(origin);
  const user = sample();
  const credentials = { username: user.username, password: user.password };
  const update = {
    currentPassword: user.password,
    newPassword: sample().password,
  };
  await first('GET', 'session', 401);
  const registered = await first('POST', 'users', 201, user);
  check(Object.keys(registered.data).sort().join() === 'id,nickname,username');
  const id = registered.data.id;
  check(id && (await first('GET', 'session', 200)).data.id === id);
  await outsider('PUT', 'me/password', 401, update);
  await second('POST', 'session', 401, {
    ...credentials,
    password: sample().password,
  });
  check((await second('POST', 'session', 200, credentials)).data.id === id);
  await first('PATCH', 'me', 200, { nickname: '星图同学' });
  const changed = (await second('GET', 'session', 200)).data;
  check(changed.nickname === '星图同学' && changed.id === id);
  await first('PUT', 'me/password', 401, {
    ...update,
    currentPassword: sample().password,
  });
  await first('GET', 'session', 200);
  await second('DELETE', 'session', 200);
  await second('GET', 'session', 401);
  await first('GET', 'session', 200);
  await second('POST', 'session', 200, credentials);
  await first('PUT', 'me/password', 200, update);
  await first('GET', 'session', 401);
  await second('GET', 'session', 401);
  await second('POST', 'session', 401, credentials);
  const fresh = await first('POST', 'session', 200, {
    ...credentials,
    password: update.newPassword,
  });
  check(fresh.data.id === id);
  await first('DELETE', 'session', 200);
  await first('GET', 'session', 401);
}
