// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { ParticipantInbox } from '@/components/ParticipantInbox';
import {
  participantApi,
  type Notice,
  type Slot,
} from '@/services/participantSchedule';
import { day, monday, week, weeklyItems } from '@/domain/participantWeek';
import { safeDestination } from '@/services/accountApi';
const start = Date.parse('2026-12-28T00:00:00+08:00');
const before = { startTime: start - 3600000, endTime: start, location: '旧馆' };
const after = { startTime: start, endTime: start + 3600000, location: '新馆' };
const change: Notice = {
  id: 'a',
  activityId: 'event',
  kind: 'activity_changed',
  createdAt: start,
  message: '地点调整',
  read: false,
  before,
  after,
};
const second: Notice = {
  ...change,
  id: 'b',
  message: '改期',
  createdAt: start + 1,
};
afterEach(() => {
  delete participantApi.inbox;
  vi.unstubAllGlobals();
});

test('北京时间周日到周一跨年，零点结束不跨日，取消与清退可单独隐藏', () => {
  expect(monday(start - 1)).toBe(start - week);
  expect(monday(start + 6 * day)).toBe(start);
  expect(safeDestination('/schedule?activity=event')).toBe(
    '/schedule?activity=event',
  );
  const slot: Slot = {
    ...before,
    id: 'x',
    title: '讲座',
    position: null,
    checkInEnabled: true,
    status: 'enrolled',
  };
  const records: Slot[] = [
    slot,
    { ...slot, id: 'y', endTime: start + 1 },
    { ...slot, ...after, id: 'z', status: 'cancelled_by_activity' },
    { ...slot, ...after, id: 'w', status: 'waitlist_expired' },
  ];
  expect(
    weeklyItems(records, start, true, false)[0].entries.map((a) => a.id),
  ).toEqual(['y']);
  expect(weeklyItems(records, start, true, true)[0].entries).toHaveLength(3);
});
function mount() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const show = async (id: string) =>
    act(async () => {
      root.render(
        <MemoryRouter>
          <ParticipantInbox accountId={id} />
        </MemoryRouter>,
      );
    });
  return { host, show, close: () => act(() => root.unmount()) };
}
test('改期前后对照，失败保留未读，单条防重、全部已读、换回账号重读', async () => {
  let data = [change, second];
  const mark = vi
    .fn(async (_id: string, ids: string[]) => {
      data = data.map((n) => (ids.includes(n.id) ? { ...n, read: true } : n));
      return data;
    })
    .mockRejectedValueOnce(new Error());
  participantApi.inbox = {
    list: async (id) => (id === 'a' ? data : []),
    mark,
    count: async () => 2,
  };
  const { host, show, close } = mount();
  await show('a');
  expect(host.textContent).toContain('2 未读');
  expect(host.textContent).toContain('旧馆');
  expect(host.textContent).toContain('新馆');
  expect(host.querySelector('a[href*="schedule"]')?.getAttribute('href')).toBe(
    '/schedule?activity=event',
  );
  const first = () => host.querySelector('li button') as HTMLButtonElement;
  await act(async () => {
    first().click();
    first().click();
  });
  expect(mark).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain('未能确认');
  expect(host.textContent).toContain('2 未读');
  await act(async () => first().click());
  expect(host.textContent).toContain('1 未读');
  await act(async () => host.querySelector('button')!.click());
  expect(mark.mock.calls[2][1]).toEqual(['a']);
  await show('b');
  expect(host.textContent).not.toContain('旧馆');
  await show('a');
  expect(host.textContent).toContain('0 未读');
  close();
});
test('切换账号后忽略迟到的上一账号通知', async () => {
  let finish!: (items: Notice[]) => void;
  const delayed = new Promise<Notice[]>((resolve) => {
    finish = resolve;
  });
  participantApi.inbox = {
    list: async (id) => (id === 'a' ? delayed : []),
    mark: async () => [],
    count: async () => 0,
  };
  const { show, host, close } = mount();
  await show('a');
  await show('b');
  await act(async () => finish([change]));
  expect(host.textContent).toContain('暂无通知');
  expect(host.textContent).not.toContain('旧馆');
  close();
});
