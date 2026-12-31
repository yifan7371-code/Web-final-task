import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as mockApi from '../fixtures/mockApi';
import { createSeedSnapshot, DEMO_USERS } from '../fixtures/seed';
import { STORE_STORAGE_KEY } from '../fixtures/storage';
import type { ApiResult } from '@/types';
import { activityInput, MINUTE, NOW } from './fixtures';

const [liu, xu, chen, lin] = DEMO_USERS;

function readResult<T>(result: ApiResult<T>): T {
  if (!result.ok) throw new Error(result.error);
  return result.data;
}

function makeStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => Array.from(entries.keys())[index] ?? null,
    removeItem: (key) => {
      entries.delete(key);
    },
    setItem: (key, value) => {
      entries.set(key, value);
    },
  };
}

beforeEach(async () => {
  vi.stubGlobal('localStorage', makeStorage());
  await mockApi.resetDemoData(NOW);
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('种子和存储恢复', () => {
  test('首次读取创建活动清单，75 分钟活动可通过快进触发清退', async () => {
    const base = NOW + 60 * MINUTE;
    const initial = readResult(await mockApi.fetchStoreSnapshot(base));
    expect(mockApi.getStorageNotice()).toBe('');
    expect(DEMO_USERS.map(({ name }) => name)).toEqual([
      '柳一帆',
      '徐楠',
      '陈悦',
      '林子涵',
    ]);
    expect(initial.activities).toHaveLength(6);
    expect(
      initial.activities.find(({ id }) => id === 'activity-tech')?.startTime,
    ).toBe(base + 75 * MINUTE);
    expect(initial.enrollments).toContainEqual(
      expect.objectContaining({
        activityId: 'activity-tech',
        status: 'waitlisted',
      }),
    );

    const swept = readResult(
      await mockApi.fetchStoreSnapshot(base + 20 * MINUTE),
    );
    expect(swept.notifications).toMatchObject([
      { type: 'waitlist_expired_1h', userId: chen.id },
    ]);
    expect(
      readResult(await mockApi.sweepExpiredWaitlists(base + 20 * MINUTE)),
    ).toEqual(swept);
  });

  test.each([
    ['损坏 JSON', '{bad json'],
    ['空字符串', ''],
    ['空值', 'null'],
    ['顶层缺字段', '{"activities":[],"enrollments":[]}'],
    [
      '实体缺字段',
      JSON.stringify({
        ...createSeedSnapshot(NOW),
        activities: [{ id: 'broken' }],
      }),
    ],
    [
      '通知字段格式不对',
      '{"activities":[],"enrollments":[],"notifications":[{"read":"false"}]}',
    ],
  ])('%s 时用种子重建快照并写回', async (_, corrupted) => {
    localStorage.setItem(STORE_STORAGE_KEY, corrupted);
    const expected = createSeedSnapshot(NOW);
    expect(await mockApi.fetchStoreSnapshot(NOW)).toEqual({
      ok: true,
      data: expected,
    });
    expect(mockApi.getStorageNotice()).toContain('已恢复演示数据');
    expect(localStorage.getItem(STORE_STORAGE_KEY)).toBe(
      JSON.stringify(expected),
    );
  });

  test('读取或写入受阻时仍可使用内存快照，恢复写入后可持久化', async () => {
    const read = vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('storage denied');
    });
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });
    const created = readResult(
      await mockApi.createActivity(activityInput(), liu, NOW),
    );
    readResult(await mockApi.fetchStoreSnapshot(NOW)).activities[0].title =
      '外部修改';
    expect(
      readResult(await mockApi.fetchStoreSnapshot(NOW)).activities,
    ).toContainEqual(created);
    expect(
      readResult(await mockApi.fetchStoreSnapshot(NOW)).activities[0].title,
    ).toBe('校园讲坛：阅读与写作');
    expect(mockApi.getStorageNotice()).toContain('刷新可能丢失');
    read.mockRestore();
    write.mockRestore();
    const recovered = readResult(await mockApi.fetchStoreSnapshot(NOW));
    expect(mockApi.getStorageNotice()).toBe('');
    expect(localStorage.getItem(STORE_STORAGE_KEY)).toBe(
      JSON.stringify(recovered),
    );
  });
});

describe('Mock API', () => {
  test('创建、编辑、报名、退出均持久化，含 script 标记的纯文本原样保存', async () => {
    const title = '  <script>演示标题</script>  ';
    const description = '课程讨论 <script>示例</script>';
    const created = readResult(
      await mockApi.createActivity(
        activityInput({ title, description }),
        liu,
        NOW,
      ),
    );
    expect(created).toMatchObject({ title, description, organizerId: liu.id });
    expect(localStorage.getItem(STORE_STORAGE_KEY)).toContain(description);
    const updated = readResult(
      await mockApi.updateActivity(
        created.id,
        { location: '教学楼 A' },
        liu,
        NOW,
      ),
    );
    expect(updated).toMatchObject({ title, description, location: '教学楼 A' });
    expect(await mockApi.enrollOrWaitlist(created.id, lin, NOW)).toMatchObject({
      ok: true,
      data: { status: 'enrolled' },
    });
    expect(
      await mockApi.withdrawEnrollment(created.id, lin, NOW),
    ).toMatchObject({ ok: true, data: { status: 'withdrawn' } });
    const { activities, enrollments } = readResult(
      await mockApi.fetchStoreSnapshot(NOW),
    );
    expect(activities).toContainEqual(updated);
    expect(enrollments).toContainEqual(
      expect.objectContaining({ activityId: created.id, status: 'withdrawn' }),
    );
  });

  test('同一时刻的两个请求共享最新名额，拒绝的请求也保存之前触发的清退', async () => {
    const target = readResult(
      await mockApi.createActivity(activityInput(), liu, NOW),
    );
    const [firstResult, secondResult] = await Promise.all([
      mockApi.enrollOrWaitlist(target.id, chen, NOW),
      mockApi.enrollOrWaitlist(target.id, lin, NOW),
    ]);
    expect(firstResult).toMatchObject({
      ok: true,
      data: { status: 'enrolled' },
    });
    expect(secondResult).toMatchObject({
      ok: true,
      data: { status: 'waitlisted' },
    });

    const atCutoff = NOW + 15 * MINUTE;
    expect(
      await mockApi.enrollOrWaitlist('activity-tech', lin, atCutoff),
    ).toMatchObject({
      ok: false,
      error: expect.stringContaining('候补已关闭'),
    });
    expect(localStorage.getItem(STORE_STORAGE_KEY)).toContain(
      'waitlist_expired_1h',
    );
  });

  test('仅本人可标记通知，单条和全部已读写入快照', async () => {
    const cancelled = readResult(
      await mockApi.cancelActivity('activity-club', '临时停电', liu, NOW),
    );
    expect(cancelled.status).toBe('cancelled');
    const afterCancel = readResult(await mockApi.fetchStoreSnapshot(NOW));
    const xuNotice = afterCancel.notifications.find(
      ({ userId }) => userId === xu.id,
    );
    if (!xuNotice) throw new Error('缺少报名者通知。');

    expect(await mockApi.markNotificationRead(xuNotice.id, chen.id)).toEqual({
      ok: true,
      data: [],
    });
    expect(
      await mockApi.markNotificationRead(xuNotice.id, xu.id),
    ).toMatchObject({ ok: true, data: [{ userId: xu.id, read: true }] });
    expect(await mockApi.markNotificationRead('all', chen.id)).toMatchObject({
      ok: true,
      data: [{ userId: chen.id, read: true }],
    });
    expect(await mockApi.markNotificationRead('all', chen.id)).toEqual({
      ok: true,
      data: [],
    });
    const afterRead = readResult(await mockApi.fetchStoreSnapshot(NOW));
    expect(
      afterRead.notifications.find(({ userId }) => userId === lin.id)?.read,
    ).toBe(false);
  });

  test('临近开场拒绝主动退出候补时仍持久化系统清退', async () => {
    await mockApi.resetDemoData(NOW);
    const at59Minutes = NOW + 16 * MINUTE;

    expect(
      await mockApi.withdrawEnrollment('activity-tech', chen, at59Minutes),
    ).toMatchObject({ ok: false });

    const saved = localStorage.getItem(STORE_STORAGE_KEY);
    expect(saved).toContain('waitlist_expired_1h');
    const snapshot = readResult(await mockApi.fetchStoreSnapshot(NOW));
    expect(snapshot.enrollments).toContainEqual(
      expect.objectContaining({
        activityId: 'activity-tech',
        userId: chen.id,
        status: 'waitlist_expired',
      }),
    );
    expect(snapshot.notifications).toMatchObject([
      {
        activityId: 'activity-tech',
        userId: chen.id,
        type: 'waitlist_expired_1h',
      },
    ]);
  });

  test('演示重置按新基准时间生成并删除本次演示的修改', async () => {
    const created = readResult(
      await mockApi.createActivity(activityInput(), liu, NOW),
    );
    const nextBase = NOW + 45 * MINUTE;
    const reset = readResult(await mockApi.resetDemoData(nextBase));
    expect(reset.activities.some(({ id }) => id === created.id)).toBe(false);
    expect(reset).toEqual(createSeedSnapshot(nextBase));
    expect(readResult(await mockApi.fetchStoreSnapshot(nextBase))).toEqual(
      reset,
    );
  });
});
