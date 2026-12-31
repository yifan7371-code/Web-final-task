// @vitest-environment jsdom

import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { SessionProvider, useSession } from '../fixtures/SessionContext';
import { StoreProvider, useStore } from '../fixtures/StoreContext';
import { findConflictingActivities } from '@/domain/conflict';
import * as api from '../fixtures/mockApi';
import { saveStoreSnapshot } from '../fixtures/storage';
import { activity, enrollment, store, NOW, MINUTE } from './fixtures';
import { DEMO_USERS } from '../fixtures/seed';

const [liu, xu, chen, lin] = DEMO_USERS;
let root: Root;
let container: HTMLDivElement;
let currentStore: ReturnType<typeof useStore>;
let session: ReturnType<typeof useSession>;

function Capture() {
  currentStore = useStore();
  session = useSession();
  return (
    <output>{currentStore.snapshot?.activities.length ?? '加载中'}</output>
  );
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  localStorage.clear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function mount() {
  await act(async () =>
    root.render(
      <StrictMode>
        <SessionProvider>
          <StoreProvider>
            <Capture />
          </StoreProvider>
        </SessionProvider>
      </StrictMode>,
    ),
  );
}

function fullActivity() {
  const target = activity('target', {
    organizerId: liu.id,
    organizerName: liu.name,
    waitlistLimit: 3,
  });
  return store(
    [target],
    [
      enrollment(target, xu),
      enrollment(target, lin, 'waitlisted', NOW - 2 * MINUTE),
      enrollment(target, chen, 'waitlisted', NOW - MINUTE),
    ],
  );
}

test('Context 扩容一次补足两个席位，发布快照与持久化中的名单和通知相同', async () => {
  saveStoreSnapshot(fullActivity());
  await mount();
  await act(async () => {
    expect(
      (await currentStore.updateActivity('target', { capacity: 3 })).ok,
    ).toBe(true);
  });
  expect(currentStore.snapshot?.enrollments.map((r) => r.status)).toEqual([
    'enrolled',
    'enrolled',
    'enrolled',
  ]);
  expect(currentStore.snapshot?.notifications.map((n) => n.userId)).toEqual([
    lin.id,
    chen.id,
  ]);
  const result = await api.fetchStoreSnapshot(NOW);
  expect(result.ok && result.data).toEqual(currentStore.snapshot);
});

test('取消写动作终止报名候补、通知全部受影响用户并释放冲突', async () => {
  const snapshot = fullActivity();
  const other = activity('other');
  saveStoreSnapshot({
    ...snapshot,
    activities: [...snapshot.activities, other],
  });
  await mount();
  expect(findConflictingActivities(snapshot, xu.id, other)).toHaveLength(1);
  await act(async () => {
    expect((await currentStore.cancelActivity('target', '天气原因')).ok).toBe(
      true,
    );
  });
  expect(
    currentStore.snapshot?.enrollments.every(
      (r) => r.status === 'cancelled_by_activity',
    ),
  ).toBe(true);
  expect(
    currentStore.snapshot?.notifications.map((n) => n.userId).sort(),
  ).toEqual([xu.id, lin.id, chen.id].sort());
  expect(
    currentStore.snapshot &&
      findConflictingActivities(currentStore.snapshot, xu.id, other),
  ).toEqual([]);
  expect(await api.fetchStoreSnapshot(NOW)).toEqual({
    ok: true,
    data: currentStore.snapshot,
  });
});

test('并发提交扩容和取消沿用串行队列，取消后的最终快照不被旧结果覆盖', async () => {
  saveStoreSnapshot(fullActivity());
  await mount();
  await act(async () => {
    const results = await Promise.all([
      currentStore.updateActivity('target', { capacity: 2 }),
      currentStore.cancelActivity('target', '场地调整'),
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
  });
  expect(currentStore.snapshot?.activities[0]).toMatchObject({
    capacity: 2,
    status: 'cancelled',
    cancelReason: '场地调整',
  });
  expect(
    currentStore.snapshot?.enrollments.every(
      (r) => r.status === 'cancelled_by_activity',
    ),
  ).toBe(true);
  expect(await api.fetchStoreSnapshot(NOW)).toEqual({
    ok: true,
    data: currentStore.snapshot,
  });
});

test('切换为非发起者后禁止扩容或取消，原状态不变', async () => {
  const before = fullActivity();
  saveStoreSnapshot(before);
  await mount();
  await act(async () => session.selectUser(xu.id));
  await act(async () => {
    expect(
      await currentStore.updateActivity('target', { capacity: 4 }),
    ).toMatchObject({
      ok: false,
      error: expect.stringContaining('只有活动发起者'),
    });
    expect(
      await currentStore.cancelActivity('target', '越权测试'),
    ).toMatchObject({
      ok: false,
      error: expect.stringContaining('只有活动发起者'),
    });
  });
  expect(currentStore.snapshot).toEqual(before);
});

test('一次写入异常不会阻断后续写队列', async () => {
  saveStoreSnapshot(fullActivity());
  await mount();
  vi.spyOn(api, 'updateActivity').mockRejectedValueOnce(
    new Error('模拟存储服务故障'),
  );
  await act(async () => {
    expect(
      await currentStore.updateActivity('target', { capacity: 2 }),
    ).toMatchObject({ ok: false });
    expect(
      (await currentStore.updateActivity('target', { capacity: 3 })).ok,
    ).toBe(true);
  });
  expect(
    currentStore.snapshot?.enrollments.filter((r) => r.status === 'enrolled'),
  ).toHaveLength(3);
});
