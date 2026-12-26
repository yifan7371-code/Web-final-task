import { createHash, randomUUID } from 'node:crypto';
import { check, device, local, sample, testOrigin } from './account-checks.mjs';
import { confirmPublic, draft } from './creation-checks.mjs';

export async function organizer(origin, scan = false) {
  const send = device(origin, 'review-cover');
  const user = sample();
  await send('POST', 'users', 201, {
    ...user,
    username: user.username.replace('qa_', 'qac_'),
  });
  const form = draft(scan);
  form.title = form.title.replace('A3', '封面 A3.2');
  const saved = (await send('POST', 'activities', 201, form)).data;
  check(
    saved.checkInEnabled === scan && /^[a-z0-9-]+$/i.test(saved.activityId),
  );
  return { send, id: saved.activityId, form };
}

export function upload(send, id, bytes, version = 0, key = randomUUID()) {
  const path = 'activities/' + id + '/cover';
  const headers = { 'X-Upload-Id': key, 'X-Cover-Version': String(version) };
  return {
    key,
    path,
    put: (status = 200, extra = {}) =>
      send('PUT', path, status, bytes, { ...headers, ...extra }),
    confirm: (status = 200) =>
      send('GET', path + '/requests/' + key, status, undefined, {
        'X-Cover-Version': String(version),
        'X-Cover-SHA256': createHash('sha256').update(bytes).digest('hex'),
      }),
  };
}

export async function publicBytes(origin, id, version, expected) {
  check(origin === local || testOrigin(origin));
  check(/^[a-z0-9-]+$/i.test(id));
  const res = await fetch(
    origin + '/api/activities/' + id + '/cover?v=' + version,
    {
      headers: { 'X-Campus-Check': 'review-cover' },
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    },
  );
  if (!expected) {
    check(res.status === 404);
    return;
  }
  check(res.status === 200 && res.headers.get('content-type') === 'image/jpeg');
  check(Buffer.from(await res.arrayBuffer()).equals(expected));
}

export function verifySaved(result, id, key, version) {
  const item = result.data;
  check(
    item.activityId === id &&
      item.uploadId === key &&
      item.coverVersion === version &&
      item.coverUrl === '/api/activities/' + id + '/cover?v=' + version,
  );
}

export async function reviewCovers(origin, photos) {
  check(origin === local || testOrigin(origin));
  const a = await organizer(origin);
  const b = await organizer(origin, true);
  const visitor = device(origin, 'review-cover');
  // 参数固定为球场、星空。首版交叉上传，换图后各自留下与主题相符的照片。
  for (const [owner, other, first, second] of [
    [a, b, photos[1], photos[0]],
    [b, a, photos[0], photos[1]],
  ]) {
    const { send, id } = owner;
    const one = upload(send, id, first);
    await upload(visitor, id, first).put(401);
    await upload(other.send, id, first).put(403);
    verifySaved(await one.put(), id, one.key, 1);
    verifySaved(await one.confirm(), id, one.key, 1);
    verifySaved(await one.put(), id, one.key, 1);
    await publicBytes(origin, id, 1, first);
    await upload(send, id, second, 0, one.key).put(409);
    await upload(send, id, second, 0).put(409);
    await publicBytes(origin, id, 1, first);
    const next = upload(send, id, second, 1);
    verifySaved(await next.put(), id, next.key, 2);
    verifySaved(await one.put(), id, one.key, 1);
    await publicBytes(origin, id, 1, null);
    await publicBytes(origin, id, 2, second);
    const detail = (await visitor('GET', 'activities/' + id, 200)).data;
    const list = (await visitor('GET', 'activities', 200)).data;
    confirmPublic(detail, owner.form, id, 2);
    confirmPublic(
      list.find((item) => item.id === id),
      owner.form,
      id,
      2,
    );
    check(detail.eligibility === 'LOGIN_REQUIRED');
    // 从公开分类独立选取原输入，避免只对照第二次上传而漏掉顺序颠倒。
    check(detail.category === owner.form.category);
    const expected = detail.category === 'sports' ? photos[0] : photos[1];
    await publicBytes(origin, id, 2, expected);
    check(
      detail.coverVersion === 2 &&
        detail.coverUrl === '/api/activities/' + id + '/cover?v=2' &&
        detail.rev === 1 &&
        detail.checkInEnabled === Boolean(owner.form.checkInEnabled),
    );
    console.log('封面版本 1 → 2，匿名内容、拒绝越权、重放和冲突保留原图通过');
  }
  for (const user of [a, b]) await user.send('DELETE', 'session', 200);
}
