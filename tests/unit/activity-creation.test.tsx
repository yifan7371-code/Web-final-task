// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { AccountProvider } from '@/context/AccountContext';
import { ProfilePage } from '@/pages/AccountPages';
import { accountApi } from '@/services/accountApi';
import {
  createActivity,
  getCreationReceipt,
  newPublicationId,
} from '@/services/activityCreationApi';
import {
  isCreationReceipt,
  isHostedList,
  normalizeCreation,
  type CreateActivity,
} from '@/types/activityCreation';

const input: CreateActivity = {
  requestId: 'sample-request',
  title: ' 周末约球 ',
  category: 'sports',
  description: '分队比赛',
  location: '东区球场',
  startTime: 1900000000000,
  endTime: 1900003600000,
  capacity: 10,
  waitlistLimit: 3,
};
const saved = {
  requestId: input.requestId,
  operation: 'create',
  activityId: 'created-id',
  detailPath: '/activities/created-id',
  rev: 1,
  checkInEnabled: false,
};
const item = {
  id: saved.activityId,
  title: '周末约球',
  rev: 1,
  location: '东区球场',
  status: 'open',
  startTime: input.startTime,
  checkInEnabled: false,
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('创建请求规范化，非法字段不转为默认选项', () => {
  expect(normalizeCreation(input)).toEqual({
    ...input,
    title: '周末约球',
    checkInEnabled: false,
  });
  expect(
    normalizeCreation({ ...input, checkInEnabled: true })?.checkInEnabled,
  ).toBe(true);
  for (const patch of [
    { requestId: '../' },
    { organizerId: 'other' },
    { checkInEnabled: null },
    { checkInEnabled: 0 },
    { checkInEnabled: 'false' },
    { capacity: 1.2 },
    { waitlistLimit: 6 },
  ])
    expect(normalizeCreation({ ...input, ...patch })).toBeNull();
  expect(newPublicationId() !== newPublicationId()).toBe(true);
});

test('回执拒绝越站路径、字段泄漏与错误类型，摘要拒绝重复编号', () => {
  expect(isCreationReceipt(saved)).toBe(true);
  for (const patch of [
    { detailPath: 'https://example.invalid' },
    { activityId: 'other' },
    { rev: 0 },
    { checkInEnabled: 1 },
    { userId: 'extra' },
  ])
    expect(isCreationReceipt({ ...saved, ...patch })).toBe(false);
  expect(isHostedList([item])).toBe(true);
  expect(isHostedList([item, item])).toBe(false);
  expect(isHostedList([{ ...item, actorId: 'other' }])).toBe(false);
});

test('断网保留请求编号，核对时只读原回执，拒绝错误编号或签到选项', async () => {
  const fetcher = vi
    .fn()
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce(Response.json({ ok: true, data: saved }))
    .mockResolvedValueOnce(
      Response.json({ ok: true, data: { ...saved, requestId: 'wrong' } }),
    )
    .mockResolvedValueOnce(
      Response.json({ ok: true, data: { ...saved, checkInEnabled: true } }),
    );
  vi.stubGlobal('fetch', fetcher);
  await expect(createActivity(input)).rejects.toMatchObject({
    code: 'NETWORK_ERROR',
  });
  expect(fetcher.mock.calls.length).toBe(1);
  const [path, opts] = fetcher.mock.calls[0];
  expect(path).toBe('/api/activities');
  expect(opts).toMatchObject({
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
  });
  expect(JSON.parse(opts.body)).toEqual(normalizeCreation(input));
  expect(await getCreationReceipt(input.requestId)).toEqual(saved);
  expect(fetcher.mock.calls[1][0]).toBe(
    '/api/activities/requests/sample-request',
  );
  await expect(getCreationReceipt(input.requestId)).rejects.toMatchObject({
    code: 'INVALID_RESPONSE',
  });
  await expect(createActivity(input)).rejects.toMatchObject({
    code: 'INVALID_RESPONSE',
  });
  await expect(getCreationReceipt('../')).rejects.toMatchObject({
    code: 'INVALID_INPUT',
  });
  expect(fetcher.mock.calls.length).toBe(4);
});

async function profile() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(accountApi, 'session').mockResolvedValue({
    id: 'fixture',
    username: 'fixture',
    nickname: '样例同学',
  });
  const node = document.createElement('div');
  const root = createRoot(node);
  await act(async () =>
    root.render(
      <MemoryRouter>
        <AccountProvider>
          <ProfilePage />
        </AccountProvider>
      </MemoryRouter>,
    ),
  );
  const click = async (label: string) =>
    act(async () => {
      const button = Array.from(node.querySelectorAll('button')).find(
        (btn) => btn.textContent === label,
      );
      if (!button) throw new Error('找不到栏目按钮');
      button.click();
    });
  const open = async (path: string, label: string) =>
    act(async () => {
      const link = node.querySelector<HTMLAnchorElement>(
        'a[href="' + path + '"]',
      );
      if (!link || link.textContent !== label)
        throw new Error('个人中心缺少真实入口 ' + label);
      link.click();
    });
  return { node, click, open, close: () => act(async () => root.unmount()) };
}

test('个人中心真实请求失败可重试，未发布时不生成示例活动', async () => {
  const fetcher = vi
    .fn()
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce(Response.json({ ok: true, data: [] }))
    .mockResolvedValueOnce(Response.json({ ok: true, data: [item] }));
  vi.stubGlobal('fetch', fetcher);
  const { node, click, open, close } = await profile();
  try {
    await click('发起管理');
    expect(node.textContent).toContain('暂时无法读取');
    await click('重新加载');
    expect(node.textContent).toContain('你还没有发起活动');
    await open('/?view=bookmarks', '我的收藏');
    expect(node.querySelector('.hosted-activities')).toBeNull();
    await click('发起管理');
    expect(
      node.querySelector('.hosted-activities a')?.getAttribute('href'),
    ).toBe(saved.detailPath);
    expect(node.textContent).toContain('无需签到');
    expect(
      node.querySelector('.hosted-activities a[href="/organizer"]')
        ?.textContent,
    ).toBe('进入发起管理');
  } finally {
    await close();
  }
});

test('离开发起摘要后旧响应不能覆盖当前栏目', async () => {
  let release!: (response: Response) => void;
  const delayed = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const fetcher = vi.fn().mockReturnValueOnce(delayed);
  vi.stubGlobal('fetch', fetcher);
  const { node, click, open, close } = await profile();
  try {
    await click('发起管理');
    expect(node.textContent).toContain('正在读取');
    await open('/schedule?view=inbox', '站内通知');
    expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
    await act(async () => release(Response.json({ ok: true, data: [item] })));
    expect(node.textContent).not.toContain(item.title);
    expect(
      node.querySelector('a[href="/schedule?view=inbox"]')?.textContent,
    ).toBe('站内通知');
    expect(node.querySelector('.hosted-activities')).toBeNull();
    expect(node.textContent).not.toContain('暂未开放');
  } finally {
    await close();
  }
});
