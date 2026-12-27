import { expect, test, vi, afterEach } from 'vitest';
import { combine, isBoard } from '@/services/checkinView';
import { requestJson } from '@/services/httpApi';
import { getRoster } from '@/services/organizerApi';
import { safeDestination } from '@/services/accountApi';
import {
  boardState,
  record,
  ensureAction,
  official,
  outcome,
  snapshotBoard,
} from '@/pages/hosting/attendance';
import { isRoster } from '@/types/organizer';
import { shareCode } from '@/pages/hosting/shareCode';
import type { Snapshot } from '@/pages/hosting/Management';
import type { RosterEntry } from '@/types/organizer';

const start = Date.parse('2027-03-06T14:00:00+08:00'),
  end = start + 7200000;
const entries: RosterEntry[] = ['one', 'two', 'three', 'four'].map(
  (enrollmentId) => ({
    nickname: '同名',
    status: 'enrolled',
    enrollmentId,
    position: null,
    endedAs: null,
  }),
);
const snapshot: Snapshot = {
  activity: {
    title: '讲座',
    category: 'lecture',
    id: 'talk',
    startTime: start,
    endTime: end,
    rev: 3,
    location: '报告厅',
    description: '分享',
    capacity: 4,
    enrolled: 4,
    waitlisted: 1,
    waitlistLimit: 3,
    remaining: 0,
    status: 'open',
    coverAlt: '讲座',
    coverVersion: 0,
    coverUrl: null,
    checkInEnabled: true,
    eligibility: 'AUTHENTICATED',
    participation: {
      choice: 'WAITLIST',
      waitlistOpen: true,
      cutoff: start - 3600000,
      status: null,
      position: null,
    },
  },
  roster: {
    status: 'open',
    entries: [
      ...entries,
      {
        nickname: '同名',
        enrollmentId: 'five',
        status: 'waitlisted',
        position: 1,
        endedAs: null,
      },
      {
        nickname: '同名',
        enrollmentId: 'six',
        status: 'withdrawn',
        position: null,
        endedAs: 'enrolled',
      },
    ],
    rev: 3,
    activityId: 'talk',
    cancelReason: null,
  },
};

function desk() {
  const b = snapshotBoard(structuredClone(snapshot));
  b.roster.serverTime = start - 7200000;
  b.roster.checkinCode = null;
  for (const row of official(b)) row.checkedInAt = null;
  return b;
}
test('0007 名单可管理，但不能把未交付的签到数据当作零人到场', () => {
  expect(isRoster(snapshot.roster)).toBe(true);
  expect(boardState(snapshotBoard(snapshot), start)).toBe('unavailable');
  const b = desk();
  delete b.roster.entries[0].checkedInAt;
  expect(boardState(b)).toBe('unavailable');
});
test('六位码保留前导零，名单拒绝畸形签到时间、错码和未约定的私有字段', () => {
  const b = desk();
  b.roster.checkinCode = '002718';
  const reply = boardReply();
  expect(isBoard(reply, 'talk')).toBe(true);
  expect(isRoster(b.roster)).toBe(false);
  for (const code of [2718, 123456, 'bad', '1234567', '12 456', '123456\n']) {
    expect(isRoster({ ...b.roster, checkinCode: code })).toBe(false);
    expect(isBoard({ ...reply, checkinCode: code }, 'talk')).toBe(false);
  }
  b.roster.entries[0].checkedInAt = NaN;
  expect(isRoster(b.roster)).toBe(false);
  expect(isRoster({ ...snapshot.roster, username: 'x' })).toBe(false);
});
test('取消、未启用和恰好结束均不能写；开场前可由发起人生成', () => {
  const b = desk();
  expect(boardState(b, end - 1)).toBe('open');
  expect(boardState(b, end)).toBe('ended');
  expect(() =>
    ensureAction(b, { method: 'generate', previous: null }),
  ).not.toThrow();
  b.activity.checkInEnabled = false;
  expect(boardState(b)).toBe('disabled');
  b.activity.status = 'cancelled';
  expect(boardState(b)).toBe('cancelled');
  expect(() =>
    ensureAction(b, { method: 'manual', enrollmentId: 'one' }),
  ).toThrow();
});
test('补签只认本场正式报名，不能按昵称误选候补与退出者', () => {
  const b = desk();
  expect(official(b)).toHaveLength(4);
  for (const enrollmentId of ['five', 'six', 'other'])
    expect(() => ensureAction(b, { method: 'manual', enrollmentId })).toThrow();
  expect(() =>
    ensureAction(b, { method: 'manual', enrollmentId: 'two' }),
  ).not.toThrow();
});
test('确认期间跨端更新码或到场记录，不能覆盖别人的新操作', () => {
  const b = desk();
  b.roster.checkinCode = '056789';
  expect(() =>
    ensureAction(b, { method: 'generate', previous: '001234' }),
  ).toThrow();
  const enrollmentId = 'one';
  const action = { method: 'manual', enrollmentId } as const;
  expect(outcome(b, action)).toContain('未确认');
  b.roster.entries[0].checkedInAt = start;
  expect(() => ensureAction(b, action)).toThrow();
  expect(outcome(b, action)).toContain('已确认到场');
  expect(() =>
    ensureAction(b, { method: 'revoke', enrollmentId, checkedInAt: start - 1 }),
  ).toThrow();
  expect(() =>
    ensureAction(b, { method: 'revoke', enrollmentId, checkedInAt: start }),
  ).not.toThrow();
});
test('海报只编码完整 URL，超长不截断，底图与定位图形完整', () => {
  const url = 'https://campus.test/activities/lecture';
  const qr = shareCode(url)!;
  expect(qr).toHaveLength(41);
  expect(qr.every((row) => row.every((n) => n === 0 || n === 1))).toBe(true);
  expect([...qr[1].slice(0, 7)]).toEqual([1, 0, 0, 0, 0, 0, 1]);
  expect(shareCode(url.padEnd(134, 'a'))).not.toBeNull();
  expect(shareCode(url.padEnd(135, 'a'))).toBeNull();
});

function boardReply() {
  return {
    activityId: 'talk',
    today: start,
    status: 'open' as const,
    endTime: end,
    checkinCode: '002718',
    updatedAt: start - 1,
    enrolled: 4,
    checkedIn: 1,
    items: [
      { enrollmentId: 'two', method: 'code' as const, checkedInAt: start },
    ],
  };
}
test('R3-03 独立签到只接受九个字段，码、计数、唯一性、时刻、结束和取消一致', () => {
  const good = boardReply(),
    row = good.items[0];
  const valid = (fields: Record<string, unknown>) =>
    isBoard({ ...good, ...fields }, 'talk');
  for (const patch of [
    { activityId: 'other' },
    { today: NaN },
    { today: start - 2 },
    { status: 'ended' },
    { endTime: 0 },
    { updatedAt: start + 1 },
    { updatedAt: null },
    { checkinCode: null },
    { checkedIn: 0 },
    { enrolled: 0 },
    { enrolled: 1.5 },
    { enrolled: -1 },
    { checkedIn: 2, items: [row, row] },
    { status: 'cancelled' },
    { status: 'cancelled', checkinCode: null },
    { today: end },
    { extra: 1 },
    { items: null },
  ])
    expect(valid(patch)).toBe(false);
  for (const patch of [
    { method: 'scan' },
    { checkedInAt: 0 },
    { checkedInAt: NaN },
    { checkedInAt: start + 1 },
    { checkedInAt: end },
    { enrollmentId: '' },
    { nickname: '同名' },
    { operatorId: 'x' },
  ])
    expect(valid({ items: [{ ...row, ...patch }] })).toBe(false);
  expect(valid({ today: end, checkinCode: null })).toBe(true);
  expect(
    valid({
      today: end,
      checkinCode: null,
      items: [{ ...row, checkedInAt: end }],
    }),
  ).toBe(false);
  expect(
    valid({
      checkinCode: null,
      updatedAt: null,
      items: [{ ...row, method: 'manual' }],
    }),
  ).toBe(true);
  const empty = {
    checkinCode: null,
    updatedAt: null,
    items: [],
    enrolled: 0,
    checkedIn: 0,
  };
  expect(valid(empty)).toBe(true);
  expect(valid({ ...empty, status: 'cancelled', updatedAt: start })).toBe(true);
});
test('R3-03 名单拒绝夹带签到字段，组合只按本场正式报名编号，不改变原始名单', () => {
  const { activity: a, roster: raw } = snapshot;
  const good = boardReply();
  expect(isRoster(raw)).toBe(true);
  for (const patch of [
    { checkinCode: null },
    { serverTime: start },
    { entries: raw.entries.map((r) => ({ ...r, checkedInAt: null })) },
  ])
    expect(isRoster({ ...raw, ...patch })).toBe(false);
  const view = combine(a, good, raw);
  expect(view?.checkinCode).toBe('002718');
  expect(view?.serverTime).toBe(start);
  expect(view?.entries.map((r) => r.checkedInAt)).toEqual([
    null,
    start,
    null,
    null,
    undefined,
    undefined,
  ]);
  expect(isRoster(view)).toBe(false);
  expect(isRoster(raw)).toBe(true);
  expect(combine(a, null, raw)).toBeNull();
  expect(combine(a, { ...good, endTime: end + 1 }, raw)).toBeNull();
  expect(combine(a, { ...good, status: 'cancelled' }, raw)).toBeNull();
  expect(combine(a, { ...good, enrolled: 5 }, raw)).toBeNull();
  for (const enrollmentId of ['five', 'six', 'foreign']) {
    const items = [{ ...good.items[0], enrollmentId }];
    expect(combine(a, { ...good, items }, raw)).toBeNull();
  }
});
function replies(values: unknown[]) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (path: string) => {
    calls.push(path.replace('/api/activities/talk', '') || 'detail');
    const data = values.shift();
    return Response.json({ ok: true, data });
  });
  return calls;
}
afterEach(() => vi.unstubAllGlobals());
test('R3-03 退出重报人数相同，前后版本变化后重取，仍不同仅允许两轮', async () => {
  const { activity, roster } = snapshot;
  const latest = {
    ...roster,
    rev: 4,
    entries: roster.entries.map((r) =>
      r.enrollmentId === 'two' ? { ...r, enrollmentId: 'new' } : r,
    ),
  };
  const old = boardReply();
  const fresh = { ...old, checkedIn: 0, items: [] };
  const calls = replies([
    activity,
    old,
    latest,
    { ...activity, rev: 4 },
    fresh,
    latest,
  ]);
  const read = () => getRoster('talk', new AbortController().signal);
  const result = await read();
  expect(result.rev).toBe(4);
  expect(result.entries[1]).toMatchObject({
    enrollmentId: 'new',
    checkedInAt: null,
  });
  const round = ['detail', '/checkins', '/roster'];
  expect(calls).toEqual([...round, ...round]);
  const retry = replies([activity, old, latest, activity, old, latest]);
  await expect(read()).rejects.toThrow('重新加载');
  expect(retry).toEqual([...round, ...round]);
  const disabled = replies([{ ...activity, checkInEnabled: false }, roster]);
  await expect(read()).resolves.toEqual(roster);
  expect(disabled).toEqual(['detail', '/roster']);
});
test('R3-03 响应不合法、状态错误与中途取消均不得补零或继续读取', async () => {
  const { activity: a, roster: r } = snapshot;
  const read = (c = new AbortController()) => getRoster('talk', c.signal);
  for (const data of [{}, null, { ...boardReply(), activityId: 'other' }]) {
    const calls = replies([a, data, r]);
    await expect(read()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    expect(calls).toEqual(['detail', '/checkins']);
  }
  for (const status of [201, 503]) {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ ok: true, data: a }))
        .mockResolvedValueOnce(
          Response.json({ ok: true, data: boardReply() }, { status }),
        ),
    );
    await expect(read()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  }
  const c = new AbortController();
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ ok: true, data: a }))
    .mockImplementationOnce(async () => {
      c.abort();
      return Response.json({ ok: true, data: boardReply() });
    });
  vi.stubGlobal('fetch', fetcher);
  await expect(read(c)).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetcher).toHaveBeenCalledTimes(2);
});
test('R3-01 允许普通票面与现场页，拒绝旧入口、越站路径、异常查询与非法编号', () => {
  for (const p of [
    '/organizer',
    '/organizer/new',
    '/organizer/a-1/edit',
    '/organizer/a-1/checkin',
    '/tickets/a_1',
  ])
    expect(safeDestination(p)).toBe(p);
  for (const p of [
    '/organizer/a-1/scan',
    '/organizer/a/report',
    '/tickets/a?week=2',
    '/organizer/a/checkin?next=//evil',
    '//example.org',
    '/tickets/../a',
    '/tickets/%2Fa',
    '/tickets/_a',
    '/tickets/a\n',
    '/tickets/a#x',
  ])
    expect(safeDestination(p)).toBe('/me');
});

test('R3-04 仅空正文签到撤销转 JSON 空对象，原有 DELETE 头和正文原样发出', async () => {
  const sent = vi.fn<typeof fetch>(async () =>
    Response.json({ ok: true, data: null }),
  );
  vi.stubGlobal('fetch', sent);
  const b = desk();
  const time = start - 7200000;
  b.roster.entries[1].checkedInAt = time;
  await record(
    b,
    { method: 'revoke', enrollmentId: 'two', checkedInAt: time },
    new AbortController().signal,
  );
  expect(sent).toHaveBeenCalledTimes(1);
  expect(sent.mock.calls[0][0]).toBe('/api/activities/talk/checkins/two');
  const options = sent.mock.calls[0][1] ?? {};
  expect(options.method).toBe('DELETE');
  expect(new Headers(options.headers).get('Content-Type')).toBe(
    'application/json',
  );
  expect(options.body).toBe('{}');
  for (const path of [
    '/api/activities/talk/checkins/two',
    '/api/activities/talk/comments/two',
  ] as const) {
    const valid = (v: unknown): v is null => v === null;
    await requestJson(path, valid, {
      method: 'DELETE',
      body: '{"extra":true}',
      headers: { 'Content-Type': 'text/plain' },
    });
    const last = sent.mock.calls.at(-1)?.[1];
    expect(last?.body).toBe('{"extra":true}');
    expect(new Headers(last?.headers).get('Content-Type')).toBe('text/plain');
  }
  await requestJson(
    '/api/activities/talk/comments/two',
    (v): v is null => v === null,
    { method: 'DELETE' },
  );
  expect(sent.mock.calls.at(-1)?.[1]?.body).toBeUndefined();
});

test('R3-04 非撤销路径、异常编号、已有正文或媒体类型均不补写，保留信号和调用参数', async () => {
  const sent = vi.fn<typeof fetch>(async () =>
    Response.json({ ok: true, data: null }),
  );
  vi.stubGlobal('fetch', sent);
  const valid = (v: unknown): v is null => v === null;
  const signal = new AbortController().signal;
  const init = { method: 'DELETE', signal, redirect: 'error' } as const;
  for (const path of [
    '/api/session',
    '/api/activities/talk/enrollments/e',
    '/api/me/bookmarks/talk',
    '/api/activities/_bad/checkins/e',
    '/api/activities/a/checkins/-e',
    '/api/activities/a/checkins/e?x=1',
    '/api/activities/a/checkins/e/revoke',
    '/api/activities/a/checkins/e/',
  ] as const) {
    await requestJson(path, valid, init);
    const opt = sent.mock.calls.at(-1)?.[1];
    expect(opt?.body).toBeUndefined();
    expect(new Headers(opt?.headers).has('Content-Type')).toBe(false);
  }
  const path = '/api/activities/a/checkins/e';
  const explicit: RequestInit[] = [
    { ...init, headers: { 'content-type': 'text/plain' } },
    { ...init, method: 'POST' },
    { ...init, body: '{"unexpected":1}' },
  ];
  for (const opt of explicit) {
    await requestJson(path, valid, opt);
    const delivered = sent.mock.calls.at(-1)?.[1];
    expect(delivered?.body).toBe(opt.body);
    expect(new Headers(delivered?.headers).get('Content-Type')).toBe(
      new Headers(opt.headers).get('Content-Type'),
    );
  }
  await requestJson(path, valid, init);
  expect(sent.mock.calls.at(-1)?.[1]).toMatchObject({
    body: '{}',
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
    redirect: 'error',
  });
  expect(init).toEqual({ method: 'DELETE', signal, redirect: 'error' });
});
