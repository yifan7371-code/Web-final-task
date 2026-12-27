import { afterEach, test, expect, vi } from 'vitest';
import {
  buildEdit,
  changes,
  initialForm,
  publish,
  validateForm,
} from '@/pages/hosting/editor';
import { transfer } from '@/pages/hosting/Cover';
import type { PublicActivity } from '@/types/publicActivity';

const form = {
  title: '校园手作',
  description: '见面交流',
  category: 'club' as const,
  location: '创新工坊',
  capacity: 8,
  waitlistLimit: 4,
  startTime: 1804330800000 + 123,
  endTime: 1804336200000 + 456,
};
const original: PublicActivity = {
  ...form,
  id: 'demo',
  enrolled: 2,
  waitlisted: 1,
  remaining: 6,
  rev: 5,
  checkInEnabled: true,
  coverAlt: '封面',
  coverUrl: null,
  coverVersion: 0,
  eligibility: 'AUTHENTICATED',
  status: 'open',
  participation: {
    choice: 'ENROLL',
    status: null,
    position: null,
    cutoff: form.startTime - 3600000,
    waitlistOpen: true,
  },
};
const input = { ...form, requestId: 'create-1', checkInEnabled: true };
const error = (status: number, code: string) =>
  Response.json({ ok: false, code, error: '操作未确认' }, { status });

afterEach(() => vi.unstubAllGlobals());
test('新活动和历史活动默认无需签到，保存编辑时排除签到字段与未变的时间', () => {
  expect(initialForm().checkInEnabled).toBe(false);
  expect(
    initialForm({
      ...original,
      checkInEnabled: undefined,
    } as unknown as PublicActivity).checkInEnabled,
  ).toBe(false);
  const f = initialForm(original);
  expect(f.startTime).toBe('2027-03-06T19:00');
  const parsed = validateForm(
    { ...f, location: '图书馆', checkInEnabled: false },
    original,
  );
  if ('issue' in parsed) throw new Error(parsed.issue.message);
  expect(changes(original, parsed.fields)).toEqual({ location: '图书馆' });
  const draft = buildEdit(original, parsed.fields);
  expect(draft?.cmd).toEqual({
    location: '图书馆',
    requestId: expect.any(String),
    expectedRev: 5,
    operation: 'edit',
  });
  expect(draft?.checkInEnabled).toBe(true);
  expect(buildEdit(original, form)).toBeNull();
});
test('空白、不可见文字、时间倒挂和缩容不进入提交', () => {
  for (const patch of [
    { title: '\u2800' },
    { location: ' ' },
    { description: '\u200b' },
    { endTime: '2027-03-06T11:00' },
    { capacity: '1' },
    { waitlistLimit: '6' },
  ]) {
    expect(
      validateForm({ ...initialForm(original), ...patch }, original),
    ).toHaveProperty('issue');
  }
});
test('断网后只核对一次原编号，未找到仍待确认，主动重试才重新写', async () => {
  const request = vi
    .fn()
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce(error(404, 'REQUEST_NOT_FOUND'))
    .mockResolvedValueOnce(
      Response.json({
        ok: true,
        data: {
          operation: 'create',
          activityId: 'event',
          detailPath: '/activities/event',
          requestId: input.requestId,
          rev: 1,
          checkInEnabled: true,
        },
      }),
    );
  vi.stubGlobal('fetch', request);
  const signal = new AbortController().signal;
  expect(await publish(input, signal)).toBeNull();
  expect(request.mock.calls.map((c) => c[0])).toEqual([
    '/api/activities',
    '/api/activities/requests/create-1',
  ]);
  expect(await publish(input, signal)).toMatchObject({ activityId: 'event' });
  expect(request.mock.calls[0][1].body).toBe(request.mock.calls[2][1].body);
});
test('换图回执来自旧版本时只展示最新封面，不用旧图覆盖', async () => {
  const job = {
    activityId: 'demo',
    uploadId: 'cover-1',
    expectedVersion: 0,
    jpeg: new Blob(['image'], { type: 'image/jpeg' }),
  };
  const latest = {
    ...original,
    coverVersion: 2,
    coverUrl: '/api/activities/demo/cover?v=2',
  };
  const request = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        ok: true,
        data: {
          activityId: 'demo',
          uploadId: job.uploadId,
          coverVersion: 1,
          coverUrl: '/api/activities/demo/cover?v=1',
        },
      }),
    )
    .mockResolvedValueOnce(Response.json({ ok: true, data: latest }));
  vi.stubGlobal('fetch', request);
  expect(await transfer(job, new AbortController().signal, true)).toEqual({
    state: 'changed',
    latest,
  });
  expect(request.mock.calls.every((c) => !c[1].method)).toBe(true);
});

test('封面压缩输出上限 120 KiB，超一个字节在发请求前拒绝', async () => {
  const { uploadCover } = await import('@/services/activityCoverApi');
  const request = vi.fn().mockResolvedValueOnce(
    Response.json({
      ok: true,
      data: {
        activityId: 'demo',
        uploadId: 'exact',
        coverVersion: 1,
        coverUrl: '/api/activities/demo/cover?v=1',
      },
    }),
  );
  vi.stubGlobal('fetch', request);
  const job = (n: number) => ({
    activityId: 'demo',
    uploadId: 'exact',
    expectedVersion: 0,
    jpeg: new Blob([new Uint8Array(n)], { type: 'image/jpeg' }),
  });
  await expect(uploadCover(job(120 * 1024))).resolves.toMatchObject({
    coverVersion: 1,
  });
  await expect(uploadCover(job(120 * 1024 + 1))).rejects.toMatchObject({
    code: 'INVALID_COVER',
  });
  expect(request).toHaveBeenCalledTimes(1);
});
