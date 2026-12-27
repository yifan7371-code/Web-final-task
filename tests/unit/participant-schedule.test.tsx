// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { MemberInbox } from '@/components/MemberInbox';
import { NoticeProvider } from '@/context/MemberNotices';
import * as account from '@/context/AccountContext';
import * as api from '@/services/memberApi';
import type { Notice, Slot, Inbox } from '@/services/memberApi';
import { day, monday, week, weeklyItems } from '@/domain/participantWeek';
import { safeDestination } from '@/services/accountApi';
const start = Date.parse('2026-12-28T00:00:00+08:00');
const before = { startTime: start - 3600000, endTime: start, location: '旧馆' };
const after = { startTime: start, endTime: start + 3600000, location: '新馆' };
const change: Notice = {
  id: 'a'.repeat(64),
  readAt: null,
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
  id: 'b'.repeat(64),
  message: '改期',
  createdAt: start + 1,
};
afterEach(() => {
  vi.restoreAllMocks();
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
    enrollmentId: 'x0',
    checkedInAt: null,
    cancelReason: null,
    title: '讲座',
    position: null,
    checkInEnabled: true,
    status: 'enrolled',
  };
  const records: Slot[] = [
    slot,
    { ...slot, id: 'y', enrollmentId: 'y0', endTime: start + 1 },
    {
      ...slot,
      ...after,
      id: 'z',
      enrollmentId: 'z0',
      cancelReason: '闭馆',
      status: 'cancelled_by_activity',
    },
    {
      ...slot,
      ...after,
      id: 'w',
      enrollmentId: 'w0',
      status: 'waitlist_expired',
    },
  ];
  expect(
    weeklyItems(records, start, true, false)[0].entries.map((a) => a.id),
  ).toEqual(['y']);
  expect(
    weeklyItems(records, start, true, true)[0].entries.map((s) => s.id),
  ).toEqual(['y', 'z']);
});
function mount(
  read: (id: string, signal: AbortSignal) => Promise<Inbox>,
  write: (signal: AbortSignal, id?: string) => Promise<Inbox>,
) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'),
    root = createRoot(host);
  vi.spyOn(api, 'getAgenda').mockResolvedValue({ today: start, items: [] });
  vi.spyOn(api, 'markInbox').mockImplementation(write);
  let owner = '';
  vi.spyOn(api, 'getInbox').mockImplementation((signal) => read(owner, signal));
  const refresh = vi.fn();
  vi.spyOn(account, 'useAccount').mockImplementation(() => ({
    status: 'ready',
    account: { id: owner, username: 'viewer', nickname: '同学' },
    saving: false,
    refresh,
    change: vi.fn(),
  }));
  const show = (id: string) =>
    act(async () => {
      owner = id;
      root.render(
        <MemoryRouter initialEntries={['/schedule?view=inbox']}>
          <NoticeProvider>
            <MemberInbox key={id} />
          </NoticeProvider>
        </MemoryRouter>,
      );
    });
  return { host, show, close: () => act(() => root.unmount()) };
}
function box(items: Notice[]): Inbox {
  return { items, unreadCount: items.filter((n) => !n.read).length };
}
test('改期前后对照，失败保留未读，单条防重、全部已读、换回账号重读', async () => {
  let data = [second, change];
  const mark = vi
    .fn(async (_signal: AbortSignal, id?: string) => {
      data = data.map((n) =>
        (!id || n.id === id) && !n.read
          ? { ...n, read: true, readAt: start + 10 }
          : n,
      );
      return box(data);
    })
    .mockRejectedValueOnce(new Error());
  const { host, show, close } = mount(
    async (id) => box(id === 'a' ? data : []),
    mark,
  );
  try {
    await show('a');
    expect(host.textContent).toContain('2 条未读');
    expect(host.textContent).toContain('旧馆');
    expect(host.textContent).toContain('新馆');
    expect(
      host.querySelector('a[href*="schedule"]')?.getAttribute('href'),
    ).toBe('/schedule?activity=event');
    const first = () => host.querySelector<HTMLButtonElement>('li button')!;
    await act(async () => {
      first().click();
      first().click();
    });
    expect(mark).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('部分通知仍未读');
    expect(host.textContent).toContain('2 条未读');
    await act(async () => first().click());
    expect(host.textContent).toContain('1 条未读');
    expect(data.map((n) => n.read)).toEqual([true, false]);
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>('.notice-tools button:last-child')!
        .click(),
    );
    expect(mark.mock.calls.map((c) => c[1])).toEqual([
      second.id,
      second.id,
      undefined,
    ]);
    expect(data.every((n) => n.read)).toBe(true);
    await show('b');
    expect(host.textContent).not.toContain('旧馆');
    await show('a');
    expect(host.textContent).toContain('全部已读');
    expect(host.querySelectorAll('.notice-item.read')).toHaveLength(2);
  } finally {
    await close();
  }
});
test('切换账号后忽略迟到的上一账号通知', async () => {
  let finish!: (items: Inbox) => void;
  let prior: AbortSignal | undefined;
  const delayed = new Promise<Inbox>((resolve) => {
    finish = resolve;
  });
  const { host, show, close } = mount(
    async (id, signal) => {
      if (id !== 'a') return box([]);
      prior = signal;
      return delayed;
    },
    async () => box([]),
  );
  try {
    await show('a');
    expect(prior?.aborted).toBe(false);
    await show('b');
    expect(prior?.aborted).toBe(true);
    await act(async () => finish(box([change])));
    expect(host.textContent).toContain('暂时没有通知');
    expect(host.textContent).not.toContain('旧馆');
  } finally {
    await close();
  }
});
