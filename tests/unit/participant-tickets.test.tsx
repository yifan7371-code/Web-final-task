// @vitest-environment jsdom
import * as http from '@/services/httpApi';
import * as enrollment from '@/services/enrollmentApi';
import { accountApi } from '@/services/accountApi';
import { loadTicket } from '@/services/participantTickets';
import { afterEach, expect, test, vi } from 'vitest';
import { calendar } from '@/domain/activityCalendar';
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
afterEach(() => vi.restoreAllMocks());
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
test('读本人资料必须核对报名版本及会话，不读取任何个人签到码', async () => {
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
    enrollmentId: 'registration',
    joinRequestId: 'test',
    status: 'enrolled',
    rev: 2,
  });
  vi.spyOn(accountApi, 'session').mockResolvedValue({
    id: 'test-user',
    username: 'test',
    nickname: '测试',
  });
  const load = () =>
    loadTicket('test-user', slot.id, new AbortController().signal);
  expect(await load()).toEqual({
    nickname: '测试',
    slot,
    rev: 2,
    enrollmentId: 'registration',
  });
  get.mockResolvedValueOnce({ ...activity, rev: 3 });
  await expect(load()).rejects.toThrow(/报名状态已变化/);
  vi.mocked(accountApi.session).mockResolvedValueOnce({
    id: 'different',
    username: 'other',
    nickname: '同名',
  });
  await expect(load()).rejects.toThrow();
  get.mockResolvedValueOnce({ ...activity, status: 'cancelled' });
  expect(await load()).toBeNull();
});
