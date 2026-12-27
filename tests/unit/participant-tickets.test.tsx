// @vitest-environment jsdom
import * as http from '@/services/httpApi';
import * as enrollment from '@/services/enrollmentApi';
import { accountApi } from '@/services/accountApi';
import { loadTicket, ticketApi } from '@/services/participantTickets';

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { TicketFace, Records } from '@/pages/ParticipantTickets';
import { calendar } from '@/domain/activityCalendar';
import {
  visibleCode,
  footprints,
  openingLead,
  type CheckIn,
  type History,
} from '@/services/participantTickets';
import { safeDestination } from '@/services/accountApi';
import type { Slot } from '@/services/participantSchedule';

const startTime = Date.parse('2027-01-01T14:00:00+08:00');
const slot: Slot = {
  id: 'lecture',
  title: '校园讲座',
  location: '报告厅',
  startTime,
  endTime: startTime + 7200000,
  checkInEnabled: true,
  status: 'enrolled',
  position: null,
};
const check: CheckIn = {
  accountId: 'test-user',
  activityId: slot.id,
  enrollmentId: 'registration',
  code: 'test-only-local-code',
  now: startTime,
  expiresAt: startTime + 60000,
};
afterEach(() => vi.unstubAllGlobals());
test('日历保留 UTC 时间、稳定编号，转义换行和标点，按字节折行', () => {
  const title = '中文标题🌷'.repeat(20);
  const file = calendar(
    { ...slot, title, location: '甲,乙;丙\\丁\r\nATTENDEE:test' },
    3,
    startTime,
  );
  for (const line of file.split('\r\n'))
    expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  expect(file.replace(/\r\n /g, '')).toContain('SUMMARY:' + title);
  expect(file).toContain('DTSTART:20270101T060000Z\r\nDTEND:20270101T080000Z');
  expect(file).toContain('UID:lecture@campus-hub.invalid\r\nSEQUENCE:3');
  expect(file).toContain('LOCATION:甲\\,乙\\;丙\\\\丁\\nATTENDEE:test');
  expect(file.endsWith('END:VCALENDAR\r\n')).toBe(true);
  expect(() =>
    calendar({ ...slot, status: 'waitlisted' }, 3, startTime),
  ).toThrow();
  expect(safeDestination('/tickets/lecture')).toBe('/tickets/lecture');
});
test('签到开放前一毫秒、开放边界、凭证过期、活动结束和无资格', () => {
  const open = startTime - openingLead;
  expect(visibleCode(slot, { ...check, now: open - 1 })).toBeUndefined();
  expect(visibleCode(slot, { ...check, now: open })).toBe(check.code);
  expect(visibleCode(slot, { ...check, expiresAt: startTime })).toBeUndefined();
  expect(
    visibleCode(slot, {
      ...check,
      now: slot.endTime,
      expiresAt: slot.endTime + 1,
    }),
  ).toBeUndefined();
  expect(
    visibleCode({ ...slot, checkInEnabled: false }, check),
  ).toBeUndefined();
  for (const status of [
    'waitlisted',
    'waitlist_expired',
    'cancelled_by_activity',
  ] as const)
    expect(visibleCode({ ...slot, status }, check)).toBeUndefined();
});
test('票面不生成扫码端明确不能接收的公开链接和无效码', () => {
  for (const code of [
    'https://campus.test/activities/lecture',
    '/activities/lecture',
    'www.example.com',
    'two words',
    'a\nb',
  ]) {
    expect(visibleCode(slot, { ...check, code })).toBeUndefined();
  }
});

test('模拟本人凭证在签到、撤销、到期和切换为无需签到时更新，不进入链接', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  function show(state: CheckIn, activity = slot) {
    act(() =>
      root.render(
        <MemoryRouter>
          <TicketFace
            ticket={{
              slot: activity,
              rev: 1,
              check: state,
              enrollmentId: state.enrollmentId,
              nickname: '小林',
            }}
            reload={() => {}}
          />
        </MemoryRouter>,
      ),
    );
  }
  try {
    show(check);
    expect(host.querySelector('svg')).not.toBeNull();
    expect(host.innerHTML).not.toContain(check.code);
    expect(host.textContent).toContain('小林');
    expect(host.textContent).toContain(check.enrollmentId);
    show({ ...check, checkedAt: startTime });
    expect(host.querySelector('svg')).toBeNull();
    expect(host.textContent).toContain('已签到');
    show({ ...check, code: 'fresh-after-revoke' });
    expect(host.querySelector('svg')).not.toBeNull();
    show({ ...check, now: slot.endTime });
    expect(host.querySelector('svg')).toBeNull();
    show(check, { ...slot, checkInEnabled: false });
    expect(host.textContent).not.toMatch(/缺席|未到场|签到码/);
    expect(host.querySelector('svg')).toBeNull();
  } finally {
    act(() => root.unmount());
  }
});
test('只有结束且有效到场计入足迹，两类报名和退出仍在历史', () => {
  const attended = { ...slot, checkedAt: startTime };
  const history: History = {
    today: slot.endTime,
    items: [
      attended,
      slot,
      { ...attended, status: 'withdrawn' },
      { ...attended, status: 'cancelled_by_activity' },
      { ...attended, checkedAt: slot.endTime },
      { ...attended, checkedAt: startTime - openingLead - 1 },
      { ...attended, title: '约球', checkInEnabled: false },
    ],
  };
  expect(footprints(history)).toEqual([attended]);
  expect(footprints({ ...history, today: slot.endTime - 1 })).toHaveLength(0);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    act(() =>
      root.render(
        <MemoryRouter>
          <Records history={history} visits={false} />
        </MemoryRouter>,
      ),
    );
    expect(host.textContent).toContain('约球');
    expect(host.textContent).toContain('已退出');
    act(() =>
      root.render(
        <MemoryRouter>
          <Records history={history} visits />
        </MemoryRouter>,
      ),
    );
    expect(host.querySelectorAll('li')).toHaveLength(1);
    expect(host.textContent).not.toContain('约球');
  } finally {
    act(() => root.unmount());
  }
});

test('本人取码与场次、账号、报名绑定，非扫码活动不调用取码服务', async () => {
  const activity: Awaited<ReturnType<typeof http.getActivity>> = {
    ...slot,
    rev: 2,
    eligibility: 'AUTHENTICATED',
    status: 'open',
    category: 'lecture',
    description: '讲座',
    capacity: 10,
    waitlistLimit: 2,
    enrolled: 1,
    waitlisted: 0,
    remaining: 9,
    coverVersion: 0,
    coverUrl: null,
    coverAlt: '讲座',
    participation: {
      status: 'enrolled',
      position: null,
      choice: 'WITHDRAW',
      cutoff: startTime - 3600000,
      waitlistOpen: false,
    },
  };
  const get = vi.spyOn(http, 'getActivity').mockResolvedValue(activity);
  vi.spyOn(enrollment, 'getMyEnrollment').mockResolvedValue({
    activityId: slot.id,
    enrollmentId: check.enrollmentId,
    joinRequestId: 'test',
    status: 'enrolled',
    rev: 2,
  });
  vi.spyOn(accountApi, 'session').mockResolvedValue({
    id: check.accountId,
    username: 'test',
    nickname: '测试',
  });
  const read = vi.fn().mockResolvedValue(check);
  ticketApi.checkIn = read;
  const load = () =>
    loadTicket(check.accountId, slot.id, new AbortController().signal);
  try {
    const ticket = await load();
    expect(ticket?.check).toEqual(check);
    expect(ticket).toMatchObject({
      enrollmentId: check.enrollmentId,
      nickname: '测试',
    });
    for (const key of ['activityId', 'accountId', 'enrollmentId']) {
      read.mockResolvedValueOnce({ ...check, [key]: 'other' });
      await expect(load()).rejects.toThrow('签到信息与报名不一致');
    }
    get.mockResolvedValueOnce({ ...activity, checkInEnabled: false });
    expect((await load())?.check).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(4);
  } finally {
    delete ticketApi.checkIn;
    vi.restoreAllMocks();
  }
});
