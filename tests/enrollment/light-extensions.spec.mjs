import { test } from '../nickname/fixtures.mjs';
import { expect } from '@playwright/test';
import { check, device, local, sample } from '../../scripts/account-checks.mjs';
import { member } from '../../scripts/creation-checks.mjs';
import {
  act,
  command,
  createEvent,
  details,
  exitCommand,
} from '../../scripts/enrollment-checks.mjs';
import {
  submit,
  edit,
  cancel,
  roster,
  confirm,
} from '../../scripts/organizer-checks.mjs';
import { isRoster } from '../../src/types/organizer.ts';
import { register } from './browser-client.mjs';
import {
  attach,
  device as browserDevice,
} from '../organizer/browser-fixture.mjs';

const get = async (send, path) => (await send('GET', path, 200)).data;
const post = async (send, path, data = {}, status = 200) =>
  (await send('POST', path, status, data)).data;
const sendCode = (code) => ({ method: 'code', code });
const manual = (enrollmentId) => ({ method: 'manual', enrollmentId });
const wrong = (code) => (code === '000000' ? '000001' : '000000');
const schedule = async (send) => (await get(send, 'me/schedule')).items;
const inbox = (send) => get(send, 'me/notices');
const mark = async (send, id = '', expected = 200) =>
  (await send('PATCH', 'me/notices' + (id ? '/' + id : ''), expected, {})).data;
const row = (db, sql, ...params) => db.prepare(sql).get(...params);
const leave = async (send, id) =>
  act(send, id, await exitCommand(send, id), 200);
const noSecret = (value, code) => {
  const body = JSON.stringify(value);
  check(
    !/checkin_?code|operator_?id|token_digest|password_record|event_key/i.test(
      body,
    ) && !body.includes(JSON.stringify(code)),
  );
};
async function twoDevices() {
  const first = device(local),
    second = device(local);
  const { username, password, nickname } = sample();
  const { id } = await post(
    first,
    'users',
    { username, password, nickname },
    201,
  );
  await post(second, 'session', { username, password });
  return { first, second, id, password };
}

async function bookmarks(a, b, c, id, db) {
  const path = 'me/bookmarks/' + id;
  const before = await details(a, id);
  check(!(await get(a, 'me/bookmarks')).length);
  for (const client of [a, b]) await client('DELETE', path, 200, {});
  const writes = await Promise.all(
    [a, b, a, b].map((send) => send('PUT', path, 200, {})),
  );
  check(
    writes.every(
      ({ data }) => data.bookmarked === true && data.activityId === id,
    ),
  );
  check(
    (await get(b, 'me/bookmarks')).join() === id &&
      !(await get(c, 'me/bookmarks')).length,
  );
  check(
    row(db, 'SELECT COUNT(*) n FROM bookmarks WHERE activity_id=?', id).n === 1,
  );
  await c('PUT', path, 200, {});
  check(!(await b('DELETE', path, 200, {})).data.bookmarked);
  check(
    !(await get(a, 'me/bookmarks')).length &&
      (await get(c, 'me/bookmarks')).join() === id,
  );
  await a('PUT', path, 200, {});
  for (const method of ['PUT', 'DELETE'])
    await a(method, 'me/bookmarks/no-such-event', 404, {});
  check(JSON.stringify(await details(a, id)) === JSON.stringify(before));
}

async function notices(host, guest, other, id, db) {
  const first = await inbox(guest);
  check(first.unreadCount === 1 && first.items[0].kind === 'waitlist_promoted');
  const start = await details(guest, id);
  const firstEdit = edit(start.rev, { location: '体育馆南门' });
  await submit(host, id, firstEdit);
  const secondEdit = edit(start.rev + 1, { location: '体育馆东门' });
  await submit(host, id, secondEdit);
  const all = await inbox(guest);
  const changes = all.items.filter((r) => r.kind === 'activity_changed');
  check(all.unreadCount === 3 && changes.length === 2);
  const earlier = changes.find((r) => r.before.location === start.location);
  const later = changes.find((r) => r.before.location === '体育馆南门');
  check(
    earlier.after.location === '体育馆南门' &&
      later.after.location === '体育馆东门',
  );
  check(
    earlier.id !== later.id &&
      [earlier, later].every((r) => /^[a-f0-9]{64}$/.test(r.id)),
  );
  check(!JSON.stringify(all).includes(firstEdit.requestId));
  await mark(other, earlier.id, 404);
  await mark(other);
  check(JSON.stringify(await inbox(guest)) === JSON.stringify(all));
  const read = await mark(guest, earlier.id);
  check(
    read.unreadCount === 2 && !read.items.find((r) => r.id === later.id).read,
  );
  const at = read.items.find((r) => r.id === earlier.id).readAt;
  check(at > 0);
  for (const response of await Promise.all([
    mark(guest, earlier.id),
    mark(guest, earlier.id),
  ]))
    check(
      response.items.find((r) => r.id === earlier.id).readAt === at &&
        response.unreadCount === 2,
    );
  check(
    row(
      db,
      'SELECT COUNT(*) n FROM enrollment_notifications WHERE activity_id=? AND read_at IS NULL',
      id,
    ).n === 2,
  );
  const both = await Promise.all([mark(guest), mark(guest)]);
  check(
    both.every(
      (r) =>
        r.unreadCount === 0 && r.items.every((n) => n.read && n.readAt > 0),
    ),
  );
  return secondEdit;
}

async function comments(host, author, other, id) {
  const path = 'activities/' + id + '/comments',
    visitor = device(local);
  const content = '<script>alert(1)</script>\n<img onerror="bad"> & 中文🌙';
  check(!(await get(visitor, path)).length);
  await post(visitor, path, { content }, 401);
  for (const value of [
    '',
    '  \n',
    '\u200b\u2800\u1160',
    '\u0301',
    '\u0000X',
    null,
    42,
    {},
    '月'.repeat(301),
  ])
    await post(author, path, { content: value }, 400);
  for (const field of ['userId', 'nickname', 'isOrganizer'])
    await post(author, path, { content, [field]: 'x' }, 400);
  const note = await post(
    author,
    path,
    { content: '  ' + content + '  ' },
    201,
  );
  check(note.canDelete && !note.isOrganizer && note.content === content);
  const publicNote = (await get(visitor, path))[0];
  check(
    !publicNote.canDelete &&
      publicNote.content === content &&
      !!publicNote.nickname,
  );
  check(
    Object.keys(publicNote).sort().join() ===
      'activityId,canDelete,content,createdAt,id,isOrganizer,nickname',
  );
  const reply = await post(host, path, { content: '好' }, 201);
  check(reply.isOrganizer && (await get(host, path)).every((r) => r.canDelete));
  const limit = await post(author, path, { content: '🌙'.repeat(300) }, 201);
  check(limit.content === '🌙'.repeat(300));
  await author('DELETE', path + '/' + limit.id, 200, {});
  await other('DELETE', path + '/' + note.id, 403, {});
  const second = await createEvent(other);
  await other(
    'DELETE',
    'activities/' + second + '/comments/' + note.id,
    404,
    {},
  );
  await author(
    'DELETE',
    'activities/' + second + '/comments/' + note.id,
    404,
    {},
  );
  check((await get(visitor, path)).length === 2);
  await host('DELETE', path + '/' + note.id, 200, {});
  check((await get(visitor, path)).length === 1);
}

test('M07 评论回复仅限同场发起人，访客可读，删除原评论同时删除回复', async () => {
  const [host, author, other] = await Promise.all(
    Array.from({ length: 3 }, () => member(local)),
  );
  const visitor = device(local);
  const path = 'activities/' + (await createEvent(host)) + '/comments';
  const elsewhere = 'activities/' + (await createEvent(other)) + '/comments';
  const question = await post(author, path, { content: '在哪里集合？' }, 201);
  const input = { content: ' 图书馆南门 ', parentId: question.id };
  expect(question.canReply).toBeUndefined();
  expect((await get(host, path))[0].canReply).toBe(true);
  await post(visitor, path, input, 401);
  for (const user of [author, other]) {
    const denied = await user('POST', path, 403, input);
    expect(denied.code).toBe('COMMENT_FORBIDDEN');
  }
  expect((await other('POST', elsewhere, 404, input)).code).toBe(
    'COMMENT_NOT_FOUND',
  );
  for (const parentId of [null, '', 1, {}, 'a/b'])
    await post(host, path, { ...input, parentId }, 400);
  await post(host, path, { ...input, canReply: true }, 400);
  await post(host, path, { ...input, content: ' ' }, 400);
  const reply = await post(host, path, input, 201);
  expect(reply).toEqual({
    id: expect.any(String),
    activityId: question.activityId,
    content: input.content.trim(),
    parentId: question.id,
    nickname: expect.any(String),
    createdAt: expect.any(Number),
    isOrganizer: true,
    canDelete: true,
  });
  await post(host, path, { ...input, parentId: reply.id }, 400);
  await author('DELETE', path + '/' + reply.id, 403, {});
  for (const user of [visitor, author, other]) {
    const list = await get(user, path);
    expect(list).toHaveLength(2);
    expect(
      list.find((item) => item.id === question.id).canReply,
    ).toBeUndefined();
    expect(list.find((item) => item.id === reply.id)).toEqual({
      ...reply,
      canDelete: false,
    });
  }
  const extra = await post(
    host,
    path,
    { ...input, content: '请提前五分钟到。' },
    201,
  );
  await host('DELETE', path + '/' + extra.id, 200, {});
  expect(await get(host, path)).toContainEqual(reply);
  await author('DELETE', path + '/' + question.id, 200, {});
  expect((await host('POST', path, 404, input)).code).toBe('COMMENT_NOT_FOUND');
  expect(await get(visitor, path)).toEqual([]);
});

async function parallelCode({ a, b, host, arrivals, code, db, eid, uid }) {
  const pair = await Promise.all(
    [a, b].map((send) => post(send, arrivals, sendCode(code))),
  );
  check(
    pair[0].checkedInAt === pair[1].checkedInAt && pair[0].method === 'code',
  );
  check(
    (await post(a, arrivals, sendCode(code))).checkedInAt ===
      pair[0].checkedInAt,
  );
  const checked = await get(host, arrivals);
  check(
    checked.checkedIn === 1 &&
      checked.items[0].enrollmentId === eid &&
      checked.checkinCode === code,
  );
  const saved = row(
    db,
    'SELECT * FROM activity_checkins WHERE enrollment_id=?',
    eid,
  );
  check(
    saved.checked_in_at === pair[0].checkedInAt &&
      saved.user_id === uid &&
      saved.operator_id === uid &&
      saved.method === 'code',
  );
  check((await schedule(b))[0].checkedInAt === saved.checked_in_at);
  return pair;
}

async function management({
  host,
  guest,
  id,
  arrivals,
  next,
  replay,
  gen,
  code,
  db,
}) {
  const marked = await post(host, arrivals, manual(next));
  check(
    marked.method === 'manual' &&
      (await schedule(guest))[0].checkedInAt === marked.checkedInAt,
  );
  check(
    row(
      db,
      'SELECT operator_id FROM activity_checkins WHERE enrollment_id=?',
      next,
    ).operator_id ===
      row(db, 'SELECT organizer_id FROM activities WHERE id=?', id)
        .organizer_id,
  );
  await submit(host, id, replay);
  await confirm(host, id, replay);
  const before = await details(host, id);
  const update = edit(before.rev, {
    startTime: before.startTime + 60000,
    endTime: before.endTime + 60000,
  });
  check((await submit(host, id, update, 409)).code === 'ACTIVE_CHECKINS');
  await confirm(host, id, update, 404);
  check(
    (await inbox(guest)).unreadCount === 0 &&
      (await details(host, id)).rev === before.rev,
  );
  await submit(host, id, edit(before.rev, { location: '综合馆' }));
  await host('DELETE', arrivals + '/' + next, 200, {});
  const retry = { ...update, expectedRev: before.rev + 1 };
  await submit(host, id, retry);
  const moved = await inbox(guest);
  check(
    moved.unreadCount === 2 &&
      moved.items.some(
        (n) =>
          n.before?.startTime === before.startTime &&
          n.after?.startTime === retry.startTime,
      ),
  );
  check((await schedule(guest))[0].startTime === retry.startTime);
  await submit(host, id, cancel(retry.expectedRev + 1, '场馆维修'));
  const final = (await schedule(guest))[0];
  check(
    final.cancelReason === '场馆维修' &&
      final.status === 'cancelled_by_activity',
  );
  const end = await inbox(guest);
  check(
    end.unreadCount === 3 &&
      end.items.some(
        (n) =>
          n.kind === 'activity_cancelled' &&
          n.cancelReason === final.cancelReason,
      ),
  );
  check((await get(host, arrivals)).checkinCode === null);
  await post(host, gen, {}, 409);
  await post(guest, arrivals, sendCode(code), 409);
  check(isRoster(await roster(host, id)));
}

test('M02/03/04/06/07/08/09/10/11/12 四账号真实 HTTP 与 D1：收藏、候补、填码、通知、评论、改期和取消', async ({
  db,
}) => {
  const [host, { first: a, second: b, id: uid }, guest, other] =
    await Promise.all([
      member(local),
      twoDevices(),
      member(local),
      member(local),
    ]);
  const id = await createEvent(host, {}, true);
  const path = 'activities/' + id,
    arrivals = path + '/checkins',
    gen = path + '/checkin-code';
  check(!(await schedule(a)).length);
  await bookmarks(a, b, guest, id, db);
  const eid = (await act(a, id, command(1))).data.enrollmentId;
  const next = (await act(guest, id, command(2, 'waitlist'))).data.enrollmentId;
  check((await schedule(guest))[0].position === 1);
  const blank = await get(host, arrivals);
  check(blank.enrolled === 1 && !blank.checkedIn && blank.checkinCode === null);
  await post(a, arrivals, sendCode('012345'), 400);
  await post(other, gen, {}, 403);
  await other('GET', arrivals, 403);
  const old = (await post(host, gen)).checkinCode;
  const code = (await post(host, gen)).checkinCode;
  check(/^\d{6}$/.test(code) && code !== old);
  await post(guest, arrivals, sendCode(code), 403);
  await post(other, arrivals, sendCode(code), 403);
  await post(a, arrivals, sendCode(old), 400);
  await post(a, arrivals, sendCode(wrong(code)), 400);
  for (const invalid of [123456, '12345', '１２３４５６', 'abc123', '0000000'])
    await post(a, arrivals, sendCode(invalid), 400);
  const pair = await parallelCode({ a, b, host, arrivals, code, db, eid, uid });
  check(isRoster(await roster(host, id)));
  for (const value of [
    await get(device(local), 'activities'),
    await details(a, id),
    await get(other, path + '/comments'),
    await schedule(b),
    await inbox(a),
    await roster(host, id),
    await get(host, 'me/hosted-activities'),
    pair,
    await get(a, path + '/enrollments/me'),
  ])
    noSecret(value, code);
  await other('DELETE', arrivals + '/' + eid, 403, {});
  await host('DELETE', arrivals + '/' + eid, 200, {});
  await host('DELETE', arrivals + '/' + eid, 200, {});
  check((await schedule(a))[0].checkedInAt === null);
  await leave(a, id);
  await post(a, arrivals, sendCode(code), 403);
  check(
    (await schedule(b))[0].status === 'withdrawn' &&
      (await schedule(guest))[0].status === 'enrolled',
  );
  const replay = await notices(host, guest, other, id, db);
  await comments(host, guest, other, id);
  await post(other, arrivals, manual(next), 403);
  await post(host, arrivals, manual(eid), 403);
  await management({ host, guest, id, arrivals, next, replay, gen, code, db });
});
test('M02/11 旧会话、来源、伪造字段、非法报文及方法均拒绝，未知接口保持 JSON 404', async () => {
  const account = sample();
  const path = 'me/bookmarks/pickup-basketball';
  async function send(url, method, body, status, cookie = '', extra = {}) {
    const response = await fetch(local + '/api/' + url, {
      method,
      body,
      headers: {
        Origin: local,
        Cookie: cookie,
        'Content-Type': 'application/json',
        ...extra,
      },
    });
    check(
      response.status === status &&
        response.headers.get('cache-control').includes('no-store'),
    );
    const result = await response.json();
    if (status >= 400)
      check(
        !result.ok && Object.keys(result).sort().join() === 'code,error,ok',
      );
    return response.headers.get('set-cookie')?.split(';')[0];
  }
  const stale = await send('users', 'POST', JSON.stringify(account), 201);
  for (const p of [
    'me/bookmarks',
    'me/schedule',
    'me/notices',
    'activities/pickup-basketball/checkins',
  ])
    await send(p, 'GET', undefined, 401, 'local_campus_sid=invalid');
  await send('session', 'DELETE', '{}', 200, stale);
  await send(path, 'PUT', '{}', 401, stale);
  const { username, password } = account;
  const valid = await send(
    'session',
    'POST',
    JSON.stringify({ username, password }),
    200,
  );
  for (const spoof of [
    { Origin: 'https://other.invalid' },
    { 'Sec-Fetch-Site': 'cross-site' },
  ])
    await send(path, 'PUT', '{}', 403, valid, spoof);
  for (const method of ['PUT', 'DELETE'])
    await send(path, method, '{}', 415, valid, {
      'Content-Type': 'text/plain',
    });
  for (const input of [
    '{',
    'null',
    '[]',
    '{"userId":"other"}',
    '{"bookmarked":1}',
  ])
    await send(path, 'PUT', input, 400, valid);
  await send(path + '?clock=1', 'PUT', '{}', 400, valid);
  await send(path, 'PUT', '{}', 400, valid, { 'X-User-Id': 'other' });
  await send('me/notices', 'PATCH', '{"id":"other"}', 400, valid);
  for (const p of [
    'me/schedule',
    'activities/pickup-basketball/comments',
    'activities/pickup-basketball/checkins',
  ])
    await send(p, 'PUT', '{}', 405, valid);
  for (const p of [
    'me/unknown',
    'activities/a/summary',
    'activities/a/checkins/x/revoke',
  ])
    await send(p, 'GET', undefined, 404, valid);
  await send(
    'me/password',
    'PUT',
    JSON.stringify({
      currentPassword: password,
      newPassword: sample().password,
    }),
    200,
    valid,
  );
  await send('me/schedule', 'GET', undefined, 401, valid);
  await send(path, 'PUT', '{}', 401, valid);
});

test('M03 两个独立浏览器上下文真实联调，收藏、刷新、跨会话取消，不拦截请求', async ({
  browser,
  db,
}) => {
  const left = await browser.newContext(),
    right = await browser.newContext();
  const user = { ...sample(), nickname: '海棠同学' };
  try {
    const { username, password } = user;
    const headers = { Origin: local };
    check(
      (
        await left.request.post(local + '/api/users', { headers, data: user })
      ).status() === 201,
    );
    check(
      (
        await right.request.post(local + '/api/session', {
          headers,
          data: { username, password },
        })
      ).status() === 200,
    );
    const a = await left.newPage(),
      b = await right.newPage();
    const { title } = await details(device(local), 'pickup-basketball');
    const toggle = (page, label) =>
      page.getByRole('button', {
        name: label + '《' + title + '》',
        exact: true,
      });
    await a.goto(local + '/');
    await toggle(a, '收藏').click();
    await expect(toggle(a, '取消收藏')).toBeEnabled();
    await b.goto(local + '/?view=bookmarks');
    await expect(toggle(b, '取消收藏')).toBeEnabled();
    await b.reload();
    await expect(toggle(b, '取消收藏')).toBeEnabled();
    const count = () =>
      row(
        db,
        'SELECT count(*) n FROM bookmarks b JOIN users u ON b.user_id=u.id WHERE u.username=?',
        username,
      ).n;
    check(count() === 1);
    await toggle(b, '取消收藏').click();
    await expect(b.getByText('这里还没有符合条件的收藏。')).toBeVisible();
    check(count() === 0);
    await a.reload();
    await expect(toggle(a, '收藏')).toBeEnabled();
  } finally {
    await Promise.all([left.close(), right.close()]);
  }
});

const saveDraft = (page, draft) =>
  page.evaluate((d) => window.management.save(d), draft);
const confirmDraft = (page, draft) =>
  page.evaluate((d) => window.management.confirm(d), draft);

async function stillUnknown(page, id) {
  const { move, cancel } = await page.evaluate(async () => {
    const p = await window.management.preview();
    return {
      move: p.edit({ endTime: p.activity.endTime + 60000 }),
      cancel: p.cancel('临时维护', true),
    };
  });
  const url = local + '/api/activities/' + id;
  for (const [draft, code] of [
    [move, 'OTHER_CONFLICT'],
    [cancel, 'ACTIVE_CHECKINS'],
    [move, null],
  ]) {
    await page.route(
      url + (draft === cancel ? '/cancel' : ''),
      (route) =>
        code
          ? route.fulfill({
              status: 409,
              json: { ok: false, code, error: '未知结果' },
            })
          : route.abort(),
      { times: 1 },
    );
    const result = await saveDraft(page, draft);
    check(
      result.state === 'pending' &&
        JSON.stringify(result.draft) === JSON.stringify(draft),
    );
  }
}

async function checkConflict(page, id, db, draft, activity) {
  const sequence = [];
  const watch = (response) => {
    const path = new URL(response.url()).pathname;
    if (path.startsWith('/api/activities/' + id))
      sequence.push(response.request().method() + ' ' + response.status());
  };
  page.on('response', watch);
  const result = await saveDraft(page, draft);
  page.off('response', watch);
  console.log(
    'M10 management.save',
    sequence.join(', '),
    result.state,
    result.code,
  );
  check(
    result.state === 'conflict' &&
      result.code === 'ACTIVE_CHECKINS' &&
      result.message === '已有正式报名者签到，请先核对到场情况。',
  );
  check(
    JSON.stringify(result.draft) === JSON.stringify(draft) &&
      JSON.stringify(result.latest) === JSON.stringify(activity),
  );
  check(sequence.join() === 'PATCH 409,GET 200');
  check(
    !row(
      db,
      'SELECT 1 FROM activity_requests WHERE request_id=?',
      draft.cmd.requestId,
    ),
  );
  check(
    row(db, 'SELECT rev FROM activities WHERE id=?', id).rev === activity.rev,
  );
}

test('R1-fix M10 浏览器真实共享服务保留改期冲突、草稿与最新详情，原回执和未知回包分开处理', async ({
  page,
  db,
}) => {
  await register(page);
  const host = browserDevice(page),
    guest = await member(local);
  const id = await createEvent(host, {}, true);
  const eid = (await act(guest, id, command(1))).data.enrollmentId;
  await post(host, 'activities/' + id + '/checkins', manual(eid));
  await attach(page, id);
  const location = await page.evaluate(async () =>
    (await window.management.preview()).edit({ location: '东区新馆' }),
  );
  const saved = await saveDraft(page, location);
  check(saved.state === 'saved' && saved.result.rev === 3);
  const { draft, activity } = await page.evaluate(async () => {
    const p = await window.management.preview();
    return {
      draft: p.edit({
        startTime: p.activity.startTime + 60000,
        endTime: p.activity.endTime + 60000,
      }),
      activity: p.activity,
    };
  });
  await checkConflict(page, id, db, draft, activity);
  check((await confirmDraft(page, draft)).state === 'pending');
  await host('DELETE', 'activities/' + id + '/checkins/' + eid, 200, {});
  const retry = await saveDraft(page, draft);
  check(retry.state === 'saved' && retry.result.rev === 4);
  check(
    JSON.stringify(await confirmDraft(page, draft)) === JSON.stringify(retry),
  );
  check(
    JSON.stringify(await saveDraft(page, location)) === JSON.stringify(saved),
  );
  check((await details(guest, id)).startTime === draft.cmd.startTime);
  // 以上为真实 HTTP + D1。以下仅模拟无法判定的响应，验证公共服务保持待确认。
  await stillUnknown(page, id);
});
