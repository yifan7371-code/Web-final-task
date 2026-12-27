// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { ActivityCommunity } from '@/components/ActivityCommunity';
import {
  accessMessage,
  communityApi,
  type CommunitySource,
  type CommunityActivity,
  type QuestionAction,
  type Rating,
} from '@/services/activityCommunity';

const now = Date.parse('2026-12-01T16:00:00+08:00');
const activity: CommunityActivity = {
  id: 'lecture',
  status: 'open',
  endTime: now,
  checkInEnabled: true,
};
const access = {
  now,
  activityId: activity.id,
  accountId: 'me',
  allowed: true,
  attended: true,
  enrolled: true,
};
const q = {
  id: 'q',
  author: '同学',
  body: '请问在哪里集合？',
  createdAt: now,
  mine: false,
};
function recap() {
  return {
    access: vi.fn(async () => access),
    photos: vi.fn(async () => []),
    photo: vi.fn(async () => new Blob()),
    mine: vi.fn(async (): Promise<Rating | null> => null),
    rate: vi.fn(async (r: Rating) => r),
  };
}
let cleanup: () => void;
afterEach(() => {
  cleanup?.();
  delete communityApi.open;
  vi.unstubAllGlobals();
});
async function mount(
  api: CommunitySource,
  viewer: string | null = 'me',
  a = activity,
) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  communityApi.open = () => api;
  const register = vi.fn();
  async function render(id: string | null) {
    await act(async () =>
      root.render(
        <MemoryRouter>
          <ActivityCommunity activity={a} viewer={id}>
            <button onClick={register}>报名</button>
          </ActivityCommunity>
        </MemoryRouter>,
      ),
    );
  }
  await render(viewer);
  const buttons = (text: string) =>
    [...host.querySelectorAll('button')].filter((b) => b.textContent === text);
  async function click(text: string, index = 0) {
    await act(async () => buttons(text)[index].click());
  }
  async function fill(label: string, value: string) {
    const area = [...host.querySelectorAll('textarea')].find(
      (t) => t.parentElement?.firstChild?.textContent === label,
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )!.set!.call(area, value);
      area.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  return { host, register, render, buttons, click, fill };
}
test('公告和问答分开重试，加载出错仍能操作报名', async () => {
  const announcement = vi
    .fn(async () => ({ body: '东门集合', updatedAt: now }))
    .mockRejectedValueOnce(new Error());
  const list = vi
    .fn(async () => ({ organizer: false, questions: [q] }))
    .mockRejectedValueOnce(new Error());
  const { host, click, register } = await mount({
    announcement,
    discussion: { list, send: list },
  });
  expect(host.querySelectorAll('[role=alert]')).toHaveLength(2);
  await click('报名');
  expect(register).toHaveBeenCalledOnce();
  await click('重新加载');
  expect(host.textContent).toContain('东门集合');
  expect(host.textContent).toContain('16:00');
  expect(list).toHaveBeenCalledOnce();
  await click('重新加载');
  expect(host.textContent).toContain(q.body);
  expect(announcement).toHaveBeenCalledTimes(2);
});
test('访客只能查看；参加者提问，删除要确认且只开放本人问题', async () => {
  const list = async () => ({ organizer: false, questions: [q] });
  const send = vi.fn(async (input: QuestionAction) =>
    input.type === 'ask'
      ? {
          organizer: false,
          questions: [q, { ...q, id: 'new', mine: true, body: input.body }],
        }
      : list(),
  );
  const { host, render, buttons, fill, click } = await mount(
    { discussion: { list, send } },
    null,
  );
  expect(host.querySelector('textarea')).toBeNull();
  expect(host.querySelector('a')?.getAttribute('href')).toBe(
    '/login?next=%2Factivities%2Flecture',
  );
  await render('me');
  expect(buttons('答复')).toHaveLength(0);
  expect(buttons('删除我的提问')).toHaveLength(0);
  await fill('提问', '    ');
  expect(buttons('提交提问')[0].disabled).toBe(true);
  await fill('提问', '  带水吗？  ');
  await click('提交提问');
  expect(host.textContent).toContain('带水吗？');
  expect(buttons('删除我的提问')).toHaveLength(1);
  await click('删除我的提问');
  await click('保留');
  expect(send).toHaveBeenCalledOnce();
  await click('删除我的提问');
  await click('确认删除');
  expect(send.mock.calls[1][0]).toEqual({ type: 'delete', questionId: 'new' });
  expect(host.textContent).not.toContain('带水吗？');
});
test('发起人答复显示身份，保留未提交的提问草稿', async () => {
  const list = async () => ({ organizer: true, questions: [q] });
  const send = vi.fn(async () => ({
    organizer: true,
    questions: [{ ...q, answer: { body: '东门', createdAt: now } }],
  }));
  const { host, click, fill, buttons } = await mount({
    discussion: { list, send },
  });
  await fill('提问', '草稿');
  await click('答复');
  await fill('答复', '东门');
  await click('提交答复');
  expect(host.textContent).toContain('发起人答复');
  expect(host.querySelector('textarea')?.value).toBe('草稿');
  expect(buttons('答复')).toHaveLength(0);
});
test('结束边界、取消、错场和换号，按两类活动分别核对资格', () => {
  expect(accessMessage(activity, 'me', access)).toBeNull();
  expect(
    accessMessage({ ...activity, checkInEnabled: false }, 'me', {
      ...access,
      attended: false,
    }),
  ).toBeNull();
  expect(
    accessMessage({ ...activity, status: 'cancelled' }, 'me', access),
  ).toBeTruthy();
  for (const change of [
    { now: now - 1 },
    { enrolled: false },
    { attended: false },
    { allowed: false },
    { accountId: 'other' },
    { activityId: 'other' },
  ])
    expect(
      accessMessage(activity, 'me', { ...access, ...change }),
    ).toBeTruthy();
});
test('未到场、访客和换号均不发起私有照片或评价读取', async () => {
  const api = recap();
  api.access.mockResolvedValueOnce({ ...access, attended: false });
  const { render, host } = await mount({ recap: api }, null);
  expect(api.access).not.toHaveBeenCalled();
  await render('me');
  expect(host.textContent).toContain('仅向有效签到');
  await render('other');
  expect(host.textContent).toContain('无法核对');
  expect(api.photos).not.toHaveBeenCalled();
  expect(api.mine).not.toHaveBeenCalled();
});
test('无需签到按正式报名反馈，失败保留输入、重试同号、连续点击只发一次', async () => {
  const api = recap();
  api.access.mockResolvedValue({ ...access, attended: false });
  const rate = vi
    .fn(async (r: Rating, key: string) => {
      expect(key).toBeTruthy();
      return r;
    })
    .mockRejectedValueOnce(new Error());
  const { host, buttons, fill, click } = await mount(
    { recap: { ...api, rate } },
    'me',
    { ...activity, checkInEnabled: false },
  );
  expect(buttons('提交反馈')[0].disabled).toBe(true);
  await act(async () =>
    host.querySelector<HTMLInputElement>('input[value="4"]')!.click(),
  );
  await fill('短评', '场地很好');
  const button = buttons('提交反馈')[0];
  await act(async () => {
    button.click();
    button.click();
  });
  expect(rate).toHaveBeenCalledOnce();
  expect(host.querySelector('textarea')?.value).toBe('场地很好');
  await click('提交反馈');
  expect(rate.mock.calls[0][1]).toBe(rate.mock.calls[1][1]);
  expect(rate.mock.calls[1][0]).toEqual({ stars: 4, comment: '场地很好' });
  expect(host.textContent).toContain('已提交反馈 · 4 星');
  expect(buttons('提交反馈')).toHaveLength(0);
});
test('相册失败不阻断已评内容，换号后旧响应被取消', async () => {
  const api = recap();
  api.photos.mockRejectedValue(new Error());
  api.mine.mockResolvedValueOnce({ stars: 5, comment: '已评内容' });
  const { host, render, buttons } = await mount({ recap: api });
  expect(host.textContent).toContain('相册加载失败');
  expect(host.textContent).toContain('已评内容');
  expect(buttons('提交评价')).toHaveLength(0);
  await render('other');
  expect(host.textContent).not.toContain('已评内容');
});

test('单张照片失败独立重试，离开后释放预览地址', async () => {
  const create = vi.fn(() => 'blob:local-preview');
  const revoke = vi.fn();
  class LocalURL extends URL {
    static createObjectURL = create;
    static revokeObjectURL = revoke;
  }
  vi.stubGlobal('URL', LocalURL);
  let fail = true;
  const photo = vi.fn(async (id: string) => {
    if (id === 'second' && fail) {
      fail = false;
      throw new Error();
    }
    return new Blob(['sample'], { type: 'image/png' });
  });
  const photos = async () => [
    { id: 'first', description: '合影' },
    { id: 'second', description: '交流' },
  ];
  const { host, render, click } = await mount({
    recap: { ...recap(), photos, photo },
  });
  expect(host.textContent).toContain('第 2 张照片加载失败');
  expect(host.querySelectorAll('.recap-photo')).toHaveLength(1);
  await click('重新加载');
  expect(host.querySelectorAll('.recap-photo')).toHaveLength(2);
  expect(photo.mock.calls.map((call) => call[0])).toEqual([
    'first',
    'second',
    'second',
  ]);
  await render(null);
  expect(revoke).toHaveBeenCalledTimes(2);
});
test('旧会话的问答和回顾资格迟到不会打开新会话中的相册', async () => {
  let finish!: (v: typeof access) => void;
  let questions!: (v: { organizer: boolean; questions: (typeof q)[] }) => void;
  const pending = new Promise<typeof access>((resolve) => {
    finish = resolve;
  });
  const delayed = new Promise<{ organizer: boolean; questions: (typeof q)[] }>(
    (resolve) => {
      questions = resolve;
    },
  );
  const api = recap();
  api.access.mockReturnValueOnce(pending);
  const list = vi
    .fn(async () => ({ organizer: false, questions: [] as (typeof q)[] }))
    .mockReturnValueOnce(delayed);
  const { host, render } = await mount({
    recap: api,
    discussion: { list, send: list },
  });
  await render('other');
  await act(async () => {
    finish(access);
    questions({ organizer: true, questions: [q] });
  });
  expect(host.textContent).not.toContain(q.body);
  expect(api.photos).not.toHaveBeenCalled();
  expect(api.mine).not.toHaveBeenCalled();
});

test('评价提交后回包丢失，只核对本人结果，不再次写入', async () => {
  const api = recap();
  api.mine
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ stars: 5, comment: '评价已保存' });
  api.rate.mockRejectedValueOnce(new Error());
  const { host, buttons, click } = await mount({ recap: api });
  await act(async () =>
    host.querySelector<HTMLInputElement>('input[value="5"]')!.click(),
  );
  await click('提交评价');
  expect(api.rate).toHaveBeenCalledOnce();
  expect(api.mine).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain('评价已保存');
  expect(buttons('提交评价')).toHaveLength(0);
});
