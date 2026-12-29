import { afterEach, expect, test, vi } from 'vitest';
import {
  checkIn,
  deleteComment,
  isComment,
  listComments,
  postComment,
  validComment,
} from '@/services/detailApi';

const comment = {
  id: 'c1',
  activityId: 'a1',
  content: '提问',
  nickname: '同学',
  createdAt: Date.now(),
  isOrganizer: false,
  canDelete: true,
};
const answer = {
  ...comment,
  id: 'c2',
  parentId: comment.id,
  nickname: '阿澄',
  content: '一号场集合。',
  isOrganizer: true,
};
const signal = new AbortController().signal;
function respond(data: unknown, status = 200) {
  const send = vi.fn(async () => Response.json({ ok: true, data }, { status }));
  vi.stubGlobal('fetch', send);
  return send;
}
afterEach(() => vi.unstubAllGlobals());
test('按去边界空白后的 Unicode 码点计数，与共享接口一致', () => {
  expect(validComment(' 🌱 '.trim().repeat(300))).toBe(true);
  expect(validComment('🌱'.repeat(301))).toBe(false);
  for (const value of ['', '  ', '\u200b', '\u0000a', 'a\ud800'])
    expect(validComment(value)).toBe(false);
  expect(validComment('<script>')).toBe(true);
});
test('拒绝跨场、混入私有字段、重复评论及不匹配的写入回执', async () => {
  expect(isComment(comment, 'a1')).toBe(true);
  expect(isComment(comment, 'a2')).toBe(false);
  expect(isComment({ ...comment, userId: 'other' }, 'a1')).toBe(false);
  respond([comment, comment]);
  await expect(listComments('a1', signal)).rejects.toMatchObject({
    code: 'INVALID_RESPONSE',
  });
  respond(comment, 201);
  await expect(postComment('a1', '不同内容', signal)).rejects.toMatchObject({
    code: 'INVALID_RESPONSE',
  });
  respond({ deleted: true, id: 'other' });
  await expect(deleteComment('a1', 'c1', signal)).rejects.toMatchObject({
    code: 'INVALID_RESPONSE',
  });
});
test('发起人可查看可回复标记，访客可读取同一评论下的多条回复', async () => {
  const root = { ...comment, canReply: true };
  respond([root, answer]);
  await expect(listComments('a1', signal)).resolves.toEqual([root, answer]);
  const visitor = [answer, comment, { ...answer, id: 'c3' }].map((row) => ({
    ...row,
    canDelete: false,
  }));
  respond(visitor);
  await expect(listComments('a1', signal)).resolves.toEqual(visitor);
});
test('回复仅允许发起人署名，拒绝跨场、孤立、自引用、多级回复和额外字段', async () => {
  for (const bad of [
    { ...comment, canReply: false },
    { ...comment, canReply: true, canDelete: false },
    { ...answer, parentId: answer.id },
    { ...answer, parentId: '' },
    { ...answer, canReply: true },
    { ...answer, userId: 'other' },
    { ...answer, isOrganizer: false },
  ])
    expect(isComment(bad, 'a1')).toBe(false);
  for (const rows of [
    [answer],
    [{ ...comment, activityId: 'a2' }, answer],
    [comment, answer, { ...answer, id: 'c3', parentId: answer.id }],
    [comment, answer, answer],
  ]) {
    respond(rows);
    await expect(listComments('a1', signal)).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  }
});
test('仅回复提交原评论编号，回执须对应原评论且可删除', async () => {
  const plain = respond(comment, 201);
  await expect(postComment('a1', '提问', signal)).resolves.toEqual(comment);
  expect(plain).toHaveBeenCalledWith(
    '/api/activities/a1/comments',
    expect.objectContaining({ body: JSON.stringify({ content: '提问' }) }),
  );
  const submit = () => postComment('a1', ' 一号场集合。 ', signal, comment.id);
  const send = respond(answer, 201);
  await expect(submit()).resolves.toEqual(answer);
  expect(send).toHaveBeenCalledWith(
    '/api/activities/a1/comments',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ content: answer.content, parentId: comment.id }),
    }),
  );
  for (const parent of ['', '../c1'])
    expect(() => postComment('a1', '答复', signal, parent)).toThrow();
  expect(send).toHaveBeenCalledTimes(1);
  for (const bad of [
    { ...answer, parentId: 'other' },
    { ...answer, canDelete: false },
    { ...comment, content: answer.content },
  ]) {
    respond(bad, 201);
    await expect(submit()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  }
  respond(answer, 201);
  await expect(postComment('a1', answer.content, signal)).rejects.toMatchObject(
    {
      code: 'INVALID_RESPONSE',
    },
  );
});
test('签到保留前导零，拒绝错报名、超时或带码的回执', async () => {
  const record = { enrollmentId: 'entry', checkedInAt: 100, method: 'manual' };
  const send = respond(record);
  const verify = () => checkIn('a1', 'entry', 101, '000012', signal);
  await expect(verify()).resolves.toEqual(record);
  expect(send).toHaveBeenCalledWith(
    '/api/activities/a1/checkins',
    expect.objectContaining({
      body: JSON.stringify({ method: 'code', code: '000012' }),
    }),
  );
  for (const changes of [
    { enrollmentId: 'other' },
    { checkedInAt: 101 },
    { checkinCode: '000012' },
  ]) {
    respond({ ...record, ...changes });
    await expect(verify()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  }
  for (const code of ['１２３４５６', '12345', '1234567', '12345a'])
    expect(() => checkIn('a1', 'entry', 101, code, signal)).toThrow();
});
