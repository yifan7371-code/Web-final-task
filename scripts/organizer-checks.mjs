import { randomUUID } from 'node:crypto';
import { check, device } from './account-checks.mjs';
import { member } from './creation-checks.mjs';
import { createEvent, command, act, details } from './enrollment-checks.mjs';

export const edit = (expectedRev, changes) => ({
  operation: 'edit',
  expectedRev,
  requestId: randomUUID(),
  ...changes,
});
export const cancel = (expectedRev, reason = '场馆临时维护') => ({
  operation: 'cancel',
  expectedRev,
  requestId: randomUUID(),
  confirmed: true,
  reason,
});
const target = (id) => 'activities/' + id;
export const roster = async (send, id, expected = 200) =>
  (await send('GET', target(id) + '/roster', expected)).data;
export const confirm = (send, id, cmd, expected = 200) =>
  send('GET', target(id) + '/management/requests/' + cmd.requestId, expected);
export function submit(send, id, cmd, expected = 200, headers) {
  return cmd.operation === 'cancel'
    ? send('POST', target(id) + '/cancel', expected, cmd, headers)
    : send('PATCH', target(id), expected, cmd, headers);
}

// 只用本次新注册的账号和刚发布的活动。实际姓名、名单和操作编号均不进入输出。
export async function reviewOrganizer(origin) {
  const visitor = device(origin, 'review-a3');
  const owner = await member(origin),
    first = await member(origin),
    next = await member(origin);
  for (const scan of [false, true]) {
    const id = await createEvent(
      owner,
      { title: '【发起管理联调 A3.4】' + (scan ? '星空讲座' : '约球') },
      scan,
    );
    await act(first, id, command(1));
    await act(next, id, command(2, 'waitlist'));
    await roster(visitor, id, 401);
    await roster(next, id, 403);
    const list = await roster(owner, id);
    check(
      list.rev === 3 &&
        list.entries.length === 2 &&
        list.entries[1].position === 1,
    );
    const move = edit(3, { location: '模拟场地甲', capacity: 2 });
    await submit(first, id, move, 403);
    await submit(owner, id, move);
    await submit(owner, id, move);
    check((await confirm(owner, id, move)).data.rev === 4);
    await confirm(next, id, move, 404);
    await submit(owner, id, edit(3, { location: '模拟旧场地' }), 409);
    check((await details(next, id)).participation.status === 'enrolled');
    await submit(owner, id, edit(4, { location: '模拟场地乙' }));
    const stop = cancel(5);
    await submit(next, id, stop, 403);
    await submit(owner, id, stop);
    await submit(owner, id, stop);
    check((await confirm(owner, id, stop)).data.rev === 6);
    const after = await roster(owner, id);
    check(
      after.cancelReason === stop.reason &&
        after.entries.length === 2 &&
        after.entries.every(
          (e) =>
            e.status === 'cancelled_by_activity' && e.endedAs === 'enrolled',
        ),
    );
    const info = await details(visitor, id);
    check(
      info.rev === 6 &&
        info.location === '模拟场地乙' &&
        info.status === 'cancelled' &&
        !info.enrolled &&
        !info.waitlisted &&
        info.checkInEnabled === scan,
    );
    console.log(
      '签到选项、取消后版本、正式人数、候补人数',
      scan,
      info.rev,
      info.enrolled,
      info.waitlisted,
    );
  }
  for (const send of [owner, first, next]) await send('DELETE', 'session', 200);
}
