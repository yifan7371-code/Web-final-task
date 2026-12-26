// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import { ActionForm, FormField } from '@/components/RequestControls';
import { getActivity, getActivities } from '@/services/httpApi';
import { isActivityList, isPublicActivity } from '@/types/publicActivity';

const row = {
  id: 'basketball',
  category: 'sports',
  title: '篮球',
  description: '集合',
  location: '球场',
  startTime: 100,
  endTime: 200,
  rev: 1,
  capacity: 10,
  remaining: 8,
  enrolled: 2,
  waitlistLimit: 2,
  waitlisted: 0,
  eligibility: 'LOGIN_REQUIRED',
  status: 'open',
  participation: {
    choice: 'LOGIN_REQUIRED',
    status: null,
    position: null,
    cutoff: 100 - 3600000,
    waitlistOpen: false,
  },
  coverVersion: 0,
  coverUrl: null,
  coverAlt: '篮球活动封面',
  checkInEnabled: false,
};

afterEach(() => vi.unstubAllGlobals());

test('公共契约拒绝不一致的余位、未知资格、重复编号与无效字段', () => {
  expect(isPublicActivity(row)).toBe(true);
  for (const patch of [
    { remaining: 10 },
    { enrolled: -1 },
    { waitlisted: 3 },
    { checkInEnabled: 'false' },
    { rev: 0 },
    { startTime: 200 },
    { id: 'bad/id' },
    { eligibility: true },
    { coverUrl: 'data:image/jpeg;base64,example' },
    { coverVersion: 1, coverUrl: '/api/activities/other/cover?v=1' },
    { coverVersion: 1, coverUrl: '/api/activities/basketball/cover?v=2' },
    { coverAlt: '' },
  ])
    expect(isPublicActivity({ ...row, ...patch })).toBe(false);
  expect(isActivityList([row, row])).toBe(false);
  expect(isActivityList([])).toBe(true);
});

test('只接受所请求的场次，并保留 JSON 错误的状态及错误码', async () => {
  const signal = new AbortController().signal;
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(Response.json({ ok: true, data: row }))
      .mockResolvedValueOnce(
        Response.json(
          { ok: false, code: 'ACTIVITY_NOT_FOUND', error: '场次不存在' },
          { status: 404 },
        ),
      )
      .mockResolvedValueOnce(
        new Response('{', { headers: { 'Content-Type': 'application/json' } }),
      ),
  );
  await expect(getActivity('lecture', signal)).rejects.toMatchObject({
    code: 'INVALID_RESPONSE',
  });
  await expect(getActivity('other', signal)).rejects.toMatchObject({
    code: 'ACTIVITY_NOT_FOUND',
    message: '场次不存在',
    status: 404,
  });
  await expect(getActivities(signal)).rejects.toMatchObject({
    code: 'INVALID_RESPONSE',
    status: 200,
  });
});

test('同一帧两次提交只保存一次，失败后保留输入并允许重试', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const rootNode = document.createElement('div');
  const root = createRoot(rootNode);
  let rejectSave: (error: Error) => void = () => {};
  const save = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<void>((_, reject) => {
          rejectSave = reject;
        }),
    )
    .mockResolvedValue(undefined);
  await act(async () =>
    root.render(
      <ActionForm submitLabel="保存" onSave={save}>
        <FormField label="昵称">
          <input name="nickname" defaultValue="小林" />
        </FormField>
      </ActionForm>,
    ),
  );
  const form = rootNode.querySelector('form')!;
  const button = rootNode.querySelector('button')!;
  const submit = () =>
    form.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );
  await act(async () => {
    submit();
    submit();
  });
  expect(button.disabled).toBe(true);
  expect(save).toHaveBeenCalledTimes(1);
  expect(save.mock.calls[0][0].get('nickname')).toBe('小林');
  await act(async () => rejectSave(new Error('网络中断')));
  expect(button.disabled).toBe(false);
  expect(rootNode.textContent).toContain('网络中断');
  await act(async () => {
    submit();
  });
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[1][0].get('nickname')).toBe('小林');
  expect(rootNode.textContent).not.toContain('网络中断');
  await act(async () => root.unmount());
});
