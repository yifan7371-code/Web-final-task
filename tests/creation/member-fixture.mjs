import { check, device, local, sample } from '../../scripts/account-checks.mjs';
import { member } from '../../scripts/creation-checks.mjs';
import {
  act,
  command,
  createEvent,
  exitCommand,
  details,
} from '../../scripts/enrollment-checks.mjs';
import { submit, edit, cancel } from '../../scripts/organizer-checks.mjs';

export const day = 86400000;
export const hour = 3600000;
export const calendar = local + '/schedule',
  inbox = calendar + '?view=inbox';
export const button = (p, name) => p.getByRole('button', { name, exact: true });
export const link = (p, name) => p.getByRole('link', { name, exact: true });
export const get = async (send, path) => (await send('GET', path, 200)).data;
export const join = async (send, id, rev = 1, wait = false) =>
  (await act(send, id, command(rev, wait ? 'waitlist' : 'enroll'))).data
    .enrollmentId;
export const leave = async (send, id) =>
  act(send, id, await exitCommand(send, id), 200);
export const change = async (host, id, fields) =>
  submit(host, id, edit((await details(host, id)).rev, fields));
export const manual = (host, id, enrollmentId) =>
  host('POST', 'activities/' + id + '/checkins', 200, {
    method: 'manual',
    enrollmentId,
  });
export async function login(ctx, user) {
  const { username, password } = user;
  check(
    (
      await ctx.request.post(local + '/api/session', {
        headers: { Origin: local },
        data: { username, password },
      })
    ).status() === 200,
  );
}
export async function setup(ctx) {
  const user = { ...sample(), nickname: '小禾同学' };
  const me = device(local);
  const uid = (await me('POST', 'users', 201, user)).data.id;
  await login(ctx, user);
  const host = await member(local);
  const { today } = await get(me, 'me/schedule');
  const base = Math.floor((today + 8 * hour) / day);
  const start = (base + 7 - ((base + 3) % 7)) * day - 8 * hour;
  const event = (title, n, h, location = '荔园南门', extra = {}) => {
    const startTime = start + n * day + h * hour;
    return createEvent(
      host,
      {
        title,
        location,
        startTime,
        endTime: startTime + 1.5 * hour,
        waitlistLimit: 3,
        ...extra,
      },
      true,
    );
  };
  return { user, uid, me, host, start, today, event };
}
export async function scene(ctx) {
  const group = await setup(ctx);
  const { me, host, event, start } = group;
  const [a, b] = await Promise.all([member(local), member(local)]);
  const monday = await event('晨光慢跑', 0, 8, '东区田径场');
  await manual(host, monday, await join(me, monday));
  const later = await event('电影赏析会', 0, 19, '文科楼 201');
  await join(me, later);
  const waiting = await event('木刻版画工坊', 1, 14, '艺术楼 B103');
  await join(a, waiting);
  await join(b, waiting, 2, true);
  await join(me, waiting, 3, true);
  const changed = await event('校园观鸟笔记', 2, 10, '荷花池畔');
  await join(me, changed);
  const debate = await event('模拟法庭体验', 3, 15, '法学院报告厅');
  await join(a, debate);
  await join(me, debate, 2, true);
  await leave(a, debate);
  const cancelled = await event('草坪音乐会', 4, 18, '南区大草坪');
  await join(me, cancelled);
  await submit(host, cancelled, cancel(2, '场地积水，演出取消'));
  await join(me, await event('旧书交换市集', 5, 10, '图书馆前广场'));
  await join(me, await event('羽毛球双打', 6, 16, '体育馆 3 号场'));
  await change(host, changed, { location: '植物园北门' });
  await change(host, changed, {
    location: '生态园入口',
    startTime: start + 2 * day + 9 * hour,
    endTime: start + 2 * day + 10.5 * hour,
  });
  return { ...group, a, b, monday, waiting, changed, cancelled };
}
export async function allNotices(ctx) {
  const g = await scene(ctx);
  const { a, host, me, event, today } = g;
  const skip = await event('读书分享', 3, 9);
  await join(a, skip);
  await join(me, skip, 2, true);
  await join(me, await event('合唱排练', 3, 9));
  await leave(a, skip);
  const expire = await event('夜观星空', 4, 21);
  await join(a, expire);
  await join(me, expire, 2, true);
  await change(host, expire, {
    startTime: today + hour / 2,
    endTime: today + hour,
  });
  return { ...g, skip, expire };
}
