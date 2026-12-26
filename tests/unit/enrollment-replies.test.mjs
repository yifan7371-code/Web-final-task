import { afterEach, expect, test, vi } from 'vitest';
import {
  isPublicActivity,
  isActivityList,
} from '../../src/types/publicActivity';
import { isEnrollmentResult } from '../../src/types/participation';
import {
  submitEnrollment,
  confirmEnrollment,
} from '../../src/services/enrollmentApi';
const empty = {
  id: 'activity',
  title: '旧场次',
  location: '教室',
  description: '讲座',
  category: 'lecture',
  startTime: 7200000,
  endTime: 8000000,
  capacity: 1,
  enrolled: 0,
  remaining: 1,
  waitlistLimit: 1,
  waitlisted: 0,
  rev: 1,
  status: 'open',
  eligibility: 'AUTHENTICATED',
  coverVersion: 0,
  coverUrl: null,
  coverAlt: '讲座',
  checkInEnabled: false,
};
const full = { enrolled: 1, remaining: 0 };
function row(choice, overrides = {}, mine = {}) {
  return {
    ...empty,
    ...overrides,
    participation: {
      choice,
      cutoff: 3600000,
      waitlistOpen: true,
      status: null,
      position: null,
      ...mine,
    },
  };
}
const waiting = { status: 'waitlisted', position: 1 };
const closed = { waitlistOpen: false };
const member = { status: 'enrolled' };
test('本人资格与人数不一致时，列表和详情都拒绝', () => {
  const bad = [
    row('WITHDRAW', {}, member),
    row('ENROLL', full),
    row('WAITLIST'),
    row('WAITLIST', full, closed),
    row('WAITLIST', { ...full, waitlisted: 1 }),
    row('QUEUE_FULL', full),
    row('WAITLIST_CLOSED', full),
    row('WAITLIST_CLOSED', {}, closed),
    row('QUEUE_FULL', { waitlisted: 1 }),
    row('WITHDRAW', { waitlisted: 1 }, { ...waiting, position: 2 }),
    row('STARTED', full),
    row('WITHDRAW', full, waiting),
    row('ENROLL', { status: 'cancelled' }),
    row('CANCELLED', {}, closed),
    row('WITHDRAW', { ...full, waitlisted: 1 }, { ...waiting, ...closed }),
    row('LOGIN_REQUIRED', { eligibility: 'LOGIN_REQUIRED' }, member),
  ];
  const accepted = bad
    .map((item, i) =>
      isPublicActivity(item) || isActivityList([item]) ? i : null,
    )
    .filter((i) => i !== null);
  expect(accepted).toEqual([]);
});
test('允许撞期保留排队且仍有空位，开始后保留正式记录，已取消场次和访客仍可读', () => {
  const good = [
    row('ENROLL'),
    row('ENROLL', { waitlisted: 1 }),
    row('WITHDRAW', { waitlisted: 1 }, waiting),
    row('WAITLIST', full),
    row('TIME_CONFLICT', full),
    row('QUEUE_FULL', { ...full, waitlisted: 1 }),
    row('ENROLL', {}, closed),
    row('WAITLIST_CLOSED', full, closed),
    row('WITHDRAW', full, member),
    row('STARTED', full, { ...member, ...closed }),
    row('CANCELLED', { status: 'cancelled' }, closed),
    row(
      'LOGIN_REQUIRED',
      { eligibility: 'LOGIN_REQUIRED', waitlistLimit: 0 },
      closed,
    ),
    row(
      'LOGIN_REQUIRED',
      { status: 'cancelled', eligibility: 'LOGIN_REQUIRED' },
      closed,
    ),
  ];
  for (const item of good) expect(isActivityList([item])).toBe(true);
});
const cmd = { operation: 'waitlist', requestId: 'request', expectedRev: 1 };
test('取消后保留原容量与登录语义，任何身份都不能带有效名额或旧顺位', () => {
  for (const guest of [true, false]) {
    const label = guest ? 'LOGIN_REQUIRED' : 'CANCELLED';
    const event = {
      status: 'cancelled',
      eligibility: guest ? 'LOGIN_REQUIRED' : 'AUTHENTICATED',
    };
    expect(isActivityList([row(label, event, closed)])).toBe(true);
    for (const invalid of [
      row(label, { ...event, ...full }, closed),
      row(label, { ...event, waitlisted: 1 }, closed),
      row(label, { ...event, ...full }, { ...member, ...closed }),
      row(label, { ...event, waitlisted: 1 }, { ...waiting, ...closed }),
      row(label, event, { ...closed, position: 1 }),
      row(guest ? 'CANCELLED' : 'LOGIN_REQUIRED', event, closed),
    ]) {
      expect(isActivityList([invalid])).toBe(false);
      expect(isPublicActivity(invalid)).toBe(false);
    }
  }
});
const receipt = {
  activityId: 'activity',
  operation: 'waitlist',
  requestId: 'request',
  enrollmentId: 'item',
  rev: 2,
  status: 'waitlisted',
  position: 1,
};
test('只接受 1～5 的整数，原场次上限可进一步收紧，历史顺位不随当前人数改变', () => {
  for (const position of [0, 6, -1, 1.5, null, '1', Number.MAX_SAFE_INTEGER]) {
    expect(isEnrollmentResult({ ...receipt, position })).toBe(false);
  }
  for (const position of [1, 5])
    expect(isEnrollmentResult({ ...receipt, position })).toBe(true);
  expect(isEnrollmentResult({ ...receipt, position: 2 }, 1)).toBe(false);
});
afterEach(() => vi.unstubAllGlobals());
test('异常错误码、错误结构和非 JSON 409 不足以确认操作失败，只查询原编号一次', async () => {
  const valid = { ok: false, code: 'QUEUE_FULL', error: '候补已满。' };
  for (const value of [
    null,
    { ...valid, error: ' ' },
    { ...valid, code: 'OTHER' },
    { ...valid, extra: true },
    { ...valid, code: 'LOGIN_REQUIRED' },
    { ...valid, code: 'NO_SEAT' },
    { ok: true, data: receipt },
  ]) {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        value
          ? Response.json(value, { status: 409 })
          : new Response('bad', { status: 409 }),
      )
      .mockResolvedValueOnce(Response.json({ ok: true, data: receipt }));
    vi.stubGlobal('fetch', fetch);
    const result = await submitEnrollment(
      'activity',
      cmd,
      new AbortController().signal,
    );
    expect(result).toEqual({ state: 'saved', result: receipt });
    expect(
      fetch.mock.calls.map(([url, o]) => [url, o.method ?? 'GET']),
    ).toEqual([
      ['/api/activities/activity/enrollments', 'POST'],
      ['/api/activities/activity/enrollments/requests/request', 'GET'],
    ]);
  }
});
test('异常回执查询不递归核对，保留待确认和原操作，真实 401 和取消仍传播', async () => {
  for (const response of [
    Response.json({ ok: true, data: { ...receipt, position: 2 } }),
    Response.json(
      { ok: false, code: 'NO_SEAT', error: '名额满' },
      { status: 409 },
    ),
    new Response('bad', { status: 409 }),
  ]) {
    const fetch = vi.fn().mockResolvedValueOnce(response);
    vi.stubGlobal('fetch', fetch);
    const outcome = await confirmEnrollment(
      'activity',
      cmd,
      new AbortController().signal,
      1,
    );
    expect(outcome).toMatchObject({ state: 'pending', cmd });
    expect(fetch).toHaveBeenCalledTimes(1);
  }
  const unauthorized = () =>
    Response.json(
      { ok: false, code: 'LOGIN_REQUIRED', error: '请登录' },
      { status: 401 },
    );
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(unauthorized())
    .mockResolvedValueOnce(unauthorized());
  vi.stubGlobal('fetch', fetch);
  for (const fn of [submitEnrollment, confirmEnrollment]) {
    await expect(
      fn('activity', cmd, new AbortController().signal),
    ).rejects.toMatchObject({ status: 401, code: 'LOGIN_REQUIRED' });
  }
  const controller = new AbortController();
  fetch.mockImplementationOnce(async () => {
    controller.abort();
    return new Response('bad', { status: 409 });
  });
  await expect(
    submitEnrollment('activity', cmd, controller.signal),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetch).toHaveBeenCalledTimes(3);
});
