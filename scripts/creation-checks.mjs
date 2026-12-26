import { randomUUID } from 'node:crypto';
import { check, device, sample } from './account-checks.mjs';

export function draft(scan = false, base = Date.now()) {
  const startTime = base + (scan ? 3 : 2) * 86400000;
  return {
    requestId: randomUUID(),
    title: scan ? '【联调样例 A3】校园星空讲座' : '【联调样例 A3】周末约球',
    category: scan ? 'lecture' : 'sports',
    description: '虚构测试场次，请勿报名。',
    location: scan ? '模拟报告厅' : '模拟球场',
    startTime,
    endTime: startTime + 3600000,
    capacity: scan ? 45 : 12,
    waitlistLimit: scan ? 5 : 2,
    ...(scan ? { checkInEnabled: true } : {}),
  };
}

export const mine = 'me/hosted-activities';
export const receiptPath = (data) => 'activities/requests/' + data.requestId;
export async function member(origin) {
  const send = device(origin, 'review-a3');
  const { username, nickname, password } = sample();
  await send('POST', 'users', 201, {
    username: username.replace(/^qa_/, 'qa3_'),
    nickname,
    password,
  });
  return send;
}

export function confirmReceipt(result, data, original) {
  const item = result.data;
  check(
    item.operation === 'create' &&
      item.requestId === data.requestId &&
      typeof item.activityId === 'string' &&
      /^[a-zA-Z0-9_-]+$/.test(item.activityId) &&
      item.detailPath === '/activities/' + item.activityId &&
      item.rev === 1 &&
      item.checkInEnabled === (data.checkInEnabled ?? false),
  );
  if (original) check(item.activityId === original.activityId);
  return item;
}

export function confirmPublic(item, draft, id, version = 0) {
  check(
    item.id === id &&
      item.title === draft.title &&
      item.location === draft.location &&
      item.category === draft.category &&
      item.description === draft.description &&
      item.startTime === draft.startTime &&
      item.endTime === draft.endTime &&
      item.capacity === draft.capacity &&
      item.waitlistLimit === draft.waitlistLimit &&
      item.rev === 1 &&
      item.checkInEnabled === (draft.checkInEnabled ?? false) &&
      item.remaining === draft.capacity &&
      item.enrolled === 0 &&
      item.waitlisted === 0,
  );
  const allowed = [
    'id',
    'title',
    'category',
    'description',
    'location',
    'startTime',
    'endTime',
    'capacity',
    'waitlistLimit',
    'enrolled',
    'waitlisted',
    'remaining',
    'rev',
    'eligibility',
    'status',
    'participation',
    'checkInEnabled',
    'coverUrl',
    'coverVersion',
    'coverAlt',
  ];
  check(
    item.coverUrl ===
      (version === 0
        ? null
        : '/api/activities/' + id + '/cover?v=' + version) &&
      item.coverVersion === version &&
      item.coverAlt === '《' + item.title + '》活动封面',
  );
  check(Object.keys(item).sort().join() === allowed.sort().join());
  check(
    item.status === 'open' &&
      item.participation.status === null &&
      item.participation.position === null &&
      item.participation.cutoff === item.startTime - 3600000 &&
      Object.keys(item.participation).sort().join() ===
        'choice,cutoff,position,status,waitlistOpen',
  );
}

// 公网专用入口只向白名单测试域发送虚构数据。此流程也在临时本地 D1 回归。
export async function reviewCreation(origin) {
  const one = await member(origin);
  const two = await member(origin);
  for (const [owner, other, scan] of [
    [one, two, false],
    [two, one, true],
  ]) {
    const data = draft(scan);
    const results = await Promise.all(
      [0, 1].map(() => owner('POST', 'activities', [200, 201], data)),
    );
    check(results.filter((r) => r.status === 201).length === 1);
    const saved = confirmReceipt(results[0], data);
    confirmReceipt(results[1], data, saved);
    confirmReceipt(await owner('GET', receiptPath(data), 200), data, saved);
    await owner('POST', 'activities', 409, {
      ...data,
      capacity: data.capacity + 1,
    });
    await other('GET', receiptPath(data), 404);
    const own = await owner('GET', mine, 200);
    check(own.data.length === 1 && own.data[0].id === saved.activityId);
    const friend = await other('GET', mine, 200);
    check(!friend.data.some((item) => item.id === saved.activityId));
    const shown = await other('GET', 'activities/' + saved.activityId, 200);
    confirmPublic(shown.data, data, saved.activityId);
  }
  for (const send of [one, two]) {
    await send('DELETE', 'session', 200);
    await send('GET', mine, 401);
  }
}
