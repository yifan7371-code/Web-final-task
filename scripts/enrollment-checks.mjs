import { randomUUID } from 'node:crypto';
import { check, device } from './account-checks.mjs';
import { draft, member } from './creation-checks.mjs';

export const pathFor = (id) => 'activities/' + id + '/enrollments';
export const details = async (send, id) =>
  (await send('GET', 'activities/' + id, 200)).data;
export const lookup = (send, id, cmd, expected = 200) =>
  send('GET', pathFor(id) + '/requests/' + cmd.requestId, expected);
export const command = (expectedRev, operation = 'enroll') => ({
  requestId: randomUUID(),
  expectedRev,
  operation,
});
export function act(send, id, cmd, expected = 201) {
  return cmd.operation === 'withdraw'
    ? send('DELETE', pathFor(id) + '/me', expected, cmd)
    : send('POST', pathFor(id), expected, cmd);
}
export async function exitCommand(send, id) {
  const { data } = await send('GET', pathFor(id) + '/me', 200);
  check(data.activityId === id);
  return {
    ...command(data.rev, 'withdraw'),
    enrollmentId: data.enrollmentId,
    joinRequestId: data.joinRequestId,
  };
}
export async function createEvent(owner, options = {}, scan = false) {
  const data = { ...draft(scan), capacity: 1, waitlistLimit: 1, ...options };
  const created = await owner('POST', 'activities', 201, data);
  return created.data.activityId;
}
// 争用只允许一人成功。失败者必须重新查看场次并亲自作出下一次选择。
async function race(devices, id, rev, operation) {
  const attempts = await Promise.all(
    devices.map(async (send) => {
      const cmd = command(rev, operation);
      const result = await act(send, id, cmd, [201, 409]);
      return { send, cmd, result };
    }),
  );
  const won = attempts.filter((a) => a.result.status === 201);
  const lost = attempts.filter((a) => a.result.status === 409);
  check(won.length === 1 && lost.length === 1);
  await lookup(lost[0].send, id, lost[0].cmd, 404);
  return [won[0], lost[0]];
}
async function scenario(id, devices, visitor, scan, observe) {
  const [winner, other] = await race(devices.slice(0, 2), id, 1, 'enroll');
  const fresh = await details(other.send, id);
  check(
    fresh.enrolled === 1 &&
      fresh.waitlisted === 0 &&
      fresh.participation.choice === 'WAITLIST' &&
      fresh.checkInEnabled === scan,
  );
  const [queued, rejected] = await race(
    [other.send, devices[2]],
    id,
    2,
    'waitlist',
  );
  const before = await details(queued.send, id);
  check(
    before.waitlisted === 1 &&
      before.participation.position === 1 &&
      before.rev === 3,
  );
  check(
    (await details(rejected.send, id)).participation.choice === 'QUEUE_FULL',
  );
  await lookup(rejected.send, id, queued.cmd, 404);
  check(
    (await act(rejected.send, id, command(3, 'waitlist'), 409)).code ===
      'QUEUE_FULL',
  );
  const exit = await exitCommand(winner.send, id);
  await act(queued.send, id, exit, 409);
  await act(visitor, id, exit, 401);
  const left = await act(winner.send, id, exit, 200);
  await act(winner.send, id, exit, 200);
  const original = (await act(queued.send, id, queued.cmd, 200)).data;
  const confirmed = (await lookup(queued.send, id, queued.cmd)).data;
  check(
    original.status === 'waitlisted' &&
      original.enrollmentId === confirmed.enrollmentId,
  );
  const now = await details(queued.send, id);
  const publicData = await details(visitor, id);
  observe?.({
    enrolled: winner.result.data,
    queued: queued.result.data,
    withdrawn: left.data,
    conflict: other.result.code,
    before: before.participation,
    after: now.participation,
    visitor: publicData.participation,
  });
  check(
    now.rev === 4 &&
      now.participation.status === 'enrolled' &&
      now.participation.position === null &&
      now.waitlisted === 0 &&
      now.enrolled === 1 &&
      now.checkInEnabled === scan,
  );
  check(
    publicData.rev === 4 &&
      publicData.enrolled === 1 &&
      publicData.participation.status === null &&
      publicData.participation.choice === 'LOGIN_REQUIRED',
  );
  console.log(
    '签到选项、版本、正式人数、候补人数',
    scan,
    now.rev,
    now.enrolled,
    now.waitlisted,
  );
}
export async function reviewEnrollment(origin, observe) {
  const visitor = device(origin, 'review-a3');
  const devices = [];
  for (let i = 0; i < 3; i++) devices.push(await member(origin));
  const host = await member(origin);
  for (const scan of [false, true]) {
    const id = await createEvent(
      host,
      {
        title: scan
          ? '【报名联调样例 A3】夜空讲座'
          : '【报名联调样例 A3】篮球约球',
      },
      scan,
    );
    await scenario(id, devices, visitor, scan, observe);
  }
  for (const send of [...devices, host]) await send('DELETE', 'session', 200);
}
