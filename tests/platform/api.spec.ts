import { expect, test } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { isActivityList } from '../../src/types/publicActivity';

const endpoint = '/api/activities';
const fields = [
  'id',
  'title',
  'category',
  'description',
  'location',
  'startTime',
  'endTime',
  'capacity',
  'waitlistLimit',
  'rev',
  'checkInEnabled',
  'enrolled',
  'waitlisted',
  'remaining',
  'eligibility',
  'status',
  'participation',
  'coverUrl',
  'coverVersion',
  'coverAlt',
].sort();

test('本地 D1 两类公开查询与人数一致，不返回名单、身份或个人码', async ({
  request,
}) => {
  const list = await request.get(endpoint);
  expect(list.status()).toBe(200);
  expect(list.headers()['cache-control']).toBe('no-store');
  const body = await list.json();
  expect(body.ok).toBe(true);
  const data: unknown = body.data;
  if (!isActivityList(data)) throw new Error('列表响应与公共契约不符');
  expect(data).toHaveLength(2);
  expect(data[0]).toMatchObject({
    id: 'pickup-basketball',
    enrolled: 2,
    capacity: 10,
    remaining: 8,
    checkInEnabled: false,
  });
  expect(data[1]).toMatchObject({
    id: 'campus-lecture',
    enrolled: 1,
    capacity: 30,
    remaining: 29,
    checkInEnabled: true,
  });
  expect(data[0].endTime).toBeLessThan(data[1].startTime);
  for (const activity of data) {
    expect(Object.keys(activity).sort()).toEqual(fields);
    expect(activity.status).toBe('open');
    expect(activity.participation).toEqual({
      choice: 'LOGIN_REQUIRED',
      status: null,
      position: null,
      cutoff: activity.startTime - 3600000,
      waitlistOpen: expect.any(Boolean),
    });
    expect(activity.coverVersion).toBe(0);
    expect(activity.coverUrl).toBeNull();
    expect(activity.coverAlt).toBe('《' + activity.title + '》活动封面');
    const detail = await request.get(endpoint + '/' + activity.id);
    expect(detail.status()).toBe(200);
    expect(await detail.json()).toEqual({ ok: true, data: activity });
    await writeFile(
      '.local/evidence/a3-4-r1/' + activity.id + '.json',
      await detail.text(),
    );
  }
  await writeFile('.local/evidence/a3-4-r1/activities.json', await list.text());
});

test('API 404、未知子路径、访客发布和编辑、未开放的方法均返回 JSON', async ({
  request,
}) => {
  for (const url of [
    '/api',
    '/api/unknown',
    endpoint + '/foo/ticket/me',
    endpoint + '/missing',
  ]) {
    const response = await request.get(url);
    expect(response.status(), url).toBe(404);
    expect(response.headers()['content-type']).toContain('application/json');
    expect(await response.json()).toMatchObject({
      ok: false,
      code: url.endsWith('/missing') ? 'ACTIVITY_NOT_FOUND' : 'API_NOT_FOUND',
    });
  }
  const write = await request.post(endpoint, {
    data: { organizerId: 'forged' },
  });
  expect(write.status()).toBe(401);
  expect(await write.json()).toMatchObject({
    ok: false,
    code: 'LOGIN_REQUIRED',
  });
  const edit = await request.patch(endpoint + '/pickup-basketball', {
    data: { checkInEnabled: true },
  });
  expect(edit.status()).toBe(401);
  expect(await edit.json()).toMatchObject({
    ok: false,
    code: 'LOGIN_REQUIRED',
  });
  const unsupported = await request.put(endpoint + '/pickup-basketball', {
    data: {},
  });
  expect(unsupported.status()).toBe(405);
  expect(unsupported.headers().allow).toBe('GET, PATCH');
  expect(await unsupported.json()).toMatchObject({
    ok: false,
    code: 'METHOD_NOT_ALLOWED',
  });
});

test('独立 SQLite 执行同一迁移，迁移前的旧行与省略选项的新行均无需签到', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(readFileSync('migrations/0001_activities.sql', 'utf8'));
    db.exec(
      "INSERT INTO activities VALUES ('old', '旧活动', 'club', '例会', '教室', 1, 2, 4, 0, 1)",
    );
    db.exec(readFileSync('migrations/0002_check_in.sql', 'utf8'));
    const seed = readFileSync('scripts/seed-preview.sql', 'utf8');
    db.exec(seed);
    db.exec(seed);
    expect(
      db
        .prepare('SELECT id, check_in_enabled FROM activities ORDER BY id')
        .all(),
    ).toEqual([
      { id: 'campus-lecture', check_in_enabled: 1 },
      { id: 'old', check_in_enabled: 0 },
      { id: 'pickup-basketball', check_in_enabled: 0 },
    ]);
  } finally {
    db.close();
  }
});
