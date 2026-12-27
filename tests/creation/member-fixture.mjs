import { expect } from '@playwright/test';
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
  const later = await event('电影赏析会', 3, 19, '文科楼 201');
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

const target = (id) => calendar + '?activity=' + id;
const notices = local + '/api/me/notices';
export const card = (p, title) =>
  p.getByRole('article', { name: title, exact: true }).first();
export const count = (db, uid) =>
  db
    .prepare(
      'SELECT count(*) n FROM enrollment_notifications WHERE user_id=? AND read_at IS NULL',
    )
    .get(uid).n;
export const twoClicks = (el) =>
  el.evaluate((b) => {
    b.click();
    b.click();
  });
export const markOne = (p) =>
  p.getByRole('button', { name: /^标为已读/ }).first();
export const markAll = (p) => button(p, '全部标为已读');
export const openDay = async (page, id, title) => {
  await page.goto(target(id));
  await expect(card(page, title)).toBeFocused();
};
export async function exitCheck(page, db, eid, label) {
  const trigger = button(page, '退出' + label);
  const requests = [];
  const capture = (r) => {
    if (r.method() === 'DELETE') requests.push(r.url());
  };
  page.on('request', capture);
  await trigger.click();
  await expect(button(page, '保留' + label)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.click();
  await button(page, '保留' + label).click();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await twoClicks(button(page, '确认退出'));
  await expect(page.getByText(/^已退出《/)).toBeFocused();
  check(dbState(db, eid) === 'withdrawn' && requests.length === 1);
  page.off('request', capture);
}
export async function changed(ctx) {
  const g = await setup(ctx);
  const id = await g.event('春日读书会', 3, 14);
  await join(g.me, id);
  await change(g.host, id, { location: '东区书吧' });
  await change(g.host, id, { location: '南区阅览室' });
  return { ...g, id };
}
export async function hold(page, url, method) {
  const captured = Promise.withResolvers(),
    release = Promise.withResolvers();
  let delayed = false;
  await page.route(url, async (route) => {
    if (delayed || route.request().method() !== method) return route.continue();
    delayed = true;
    const reply = await route.fetch();
    captured.resolve(reply.status());
    await release.promise;
    await route.fulfill({ response: reply });
  });
  return { captured: captured.promise, release: () => release.resolve() };
}
export async function switchAccount(ctx, p) {
  const headers = { Origin: local };
  check(
    (
      await ctx.request.delete(local + '/api/session', { headers, data: {} })
    ).ok(),
  );
  check(
    (
      await ctx.request.post(local + '/api/users', { headers, data: sample() })
    ).ok(),
  );
  const done = p.waitForResponse((r) => r.url() === notices && r.ok());
  await p.evaluate(() => {
    const c = new BroadcastChannel('campus-account');
    c.postMessage('refresh');
    c.close();
  });
  await done;
}
export async function watchOperations(page) {
  await page.addInitScript(() => {
    const fetcher = window.fetch;
    window.operations = [];
    window.fetch = (url, init) => {
      const method = init?.method || 'GET';
      const item = {
        path: new URL(url, location.href).href,
        method,
        aborted: false,
        done: false,
      };
      window.operations.push(item);
      init?.signal?.addEventListener('abort', () => {
        item.aborted = true;
      });
      return fetcher(url, init).finally(() => {
        item.done = true;
      });
    };
  });
}
export const sent = (p, method) =>
  p.evaluate(
    (m) => window.operations.filter((r) => r.method === m).length,
    method,
  );
// 在释放前锁定这一条请求的序号，已完成的旧请求不能满足本次取消检查。
export async function pendingProbe(page, url, method = 'GET') {
  const ids = await page.evaluate(
    ([url, method]) =>
      window.operations.flatMap((r, i) => {
        const path = url.endsWith('/*')
          ? r.path.startsWith(url.slice(0, -1))
          : r.path === url;
        return path && r.method === method && !r.done && !r.aborted ? [i] : [];
      }),
    [url, method],
  );
  expect(ids).toHaveLength(1);
  return () => page.evaluate((i) => window.operations[i]?.aborted, ids[0]);
}

export const dbState = (db, id) =>
  db.prepare('SELECT status FROM enrollments WHERE id=?').get(id).status;
