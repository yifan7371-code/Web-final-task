import { getActivity, requestJson } from '../src/services/httpApi';
import { isObject, type PublicActivity } from '../src/types/publicActivity';
import { listComments, postComment, checkIn } from '../src/services/detailApi';
import { getAgenda, getInbox, markInbox } from '../src/services/memberApi';
import {
  getMyEnrollment,
  prepareJoin,
  prepareExit,
  submitEnrollment,
} from '../src/services/enrollmentApi';
import {
  getRawRoster,
  prepareCancellation,
  prepareEdit,
  submitManagement,
} from '../src/services/organizerApi';
import { readBoard } from '../src/services/checkinView';
import { isLesson, type DemoState } from './state';

const roles = new Map([
  ['bookmark', 'li'],
  ['comment', 'li'],
  ['reply', 'host'],
  ['enroll', 'li'],
  ['race', 'xu'],
  ['release', 'li'],
  ['wait', 'xu'],
  ['checkin', 'xu'],
  ['read', 'xu'],
  ['notices', 'xu'],
  ['move', 'host'],
  ['code', 'host'],
  ['undo', 'host'],
  ['cancel', 'host'],
]);
const courts = ['东区篮球场 1 号场', '东区篮球场 2 号场'];
const question = '第一次参加投篮体验课，需要自己带篮球吗？';
const answer = '不用自带，现场会准备篮球。穿运动鞋来就好。';
const questionKey = (id: string) => 'guide:question:' + id;
export const questionId = (id: string) =>
  sessionStorage.getItem(questionKey(id));
const revKey = (id: string) => 'guide:open-rev:' + id;
export function openRevision(id: string) {
  const rev = Number(sessionStorage.getItem(revKey(id)));
  return Number.isSafeInteger(rev) && rev > 0 ? rev : null;
}
export function resetRehearsal(id: string) {
  for (const key of [
    revKey(id),
    questionKey(id),
    'guide:xu:' + id,
    'guide:arrival:' + id,
  ])
    sessionStorage.removeItem(key);
}
const json = (method: string, signal: AbortSignal): RequestInit => ({
  method,
  signal,
  redirect: 'error',
  headers: { 'Content-Type': 'application/json' },
  body: '{}',
});
function ensure(
  ok: unknown,
  message = '演示状态有变化，请重新核对体验课。',
): asserts ok {
  if (!ok) throw new Error(message);
}

// 独立演示工具提供身份和场次归属，业务操作仍由正式页面的同源接口完成。
async function course(id: string, actor: string, signal: AbortSignal) {
  ensure(isLesson(id));
  const response = await fetch('/api/demo', {
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
  });
  ensure(response.ok);
  const state: DemoState = await response.json();
  ensure(
    state.ready && state.unlocked && state.viewer === actor,
    '请先解锁演示工具并切换到本步身份。',
  );
  const row = state.activities.find((item) => item.id === id);
  ensure(
    row &&
      'owner' in row &&
      row.owner === 'host' &&
      row.title === '投篮体验课' &&
      !row.cancelled,
  );
  const item = await getActivity(id, signal);
  ensure(
    item.title === row.title &&
      item.eligibility === 'AUTHENTICATED' &&
      item.status === 'open' &&
      item.checkInEnabled &&
      item.endTime > state.now &&
      item.capacity === 1 &&
      item.waitlistLimit === 2 &&
      courts.includes(item.location),
    '请确认投篮体验课未结束、开启签到，正式名额为 1，候补名额为 2。',
  );
  return item;
}

async function registration(
  action: string,
  item: PublicActivity,
  signal: AbortSignal,
) {
  const { id, rev, participation: p } = item;
  const exit = action === 'release';
  if (exit && !p.status) return;
  if (action === 'enroll' && p.status === 'enrolled') {
    // 请求可能已写入，但浏览器在收到回执前断网。仅恢复本轮已记录的版本。
    const previous = openRevision(id);
    ensure(previous && previous + 1 === rev, '请从空场报名重新开始抢位演示。');
    return;
  }
  if (action === 'wait' && p.status) {
    const own = await getMyEnrollment(id, signal);
    ensure(own.rev === rev);
    sessionStorage.setItem('guide:xu:' + id, own.enrollmentId);
    return;
  }
  if (exit) {
    ensure(
      p.status === 'enrolled' && item.waitlisted === 1,
      '请先让徐楠加入候补。',
    );
  } else {
    ensure(
      !item.waitlisted &&
        p.choice === (action === 'wait' ? 'WAITLIST' : 'ENROLL'),
      '请核对剩余名额、日程冲突和候补截止时间。',
    );
  }
  const cmd = exit
    ? prepareExit(await getMyEnrollment(id, signal))
    : prepareJoin(rev, action === 'wait' ? 'waitlist' : 'enroll');
  ensure(cmd.expectedRev === rev);
  if (action === 'enroll') sessionStorage.setItem(revKey(id), String(rev));
  const result = await submitEnrollment(id, cmd, signal, item.waitlistLimit);
  if (result.state !== 'saved') throw new Error(result.message);
  if (action === 'wait')
    sessionStorage.setItem('guide:xu:' + id, result.result.enrollmentId);
}

async function raceForLastSeat(item: PublicActivity, signal: AbortSignal) {
  const previous = openRevision(item.id);
  const full = (a: PublicActivity) =>
    a.rev === item.rev &&
    a.enrolled === 1 &&
    a.remaining === 0 &&
    a.waitlisted === 0 &&
    !a.participation.status &&
    a.participation.choice === 'WAITLIST';
  ensure(
    previous !== null && previous + 1 === item.rev && full(item),
    '未找到本轮报名时的旧版本，或名额有变化。请从抢最后一席重新开始。',
  );
  // 用报名时保存的实际版本发请求。submitEnrollment 仅对合法的 409 进入
  // conflict 分支，并重新读取活动；不把失败的报名直接转成候补。
  const result = await submitEnrollment(
    item.id,
    prepareJoin(previous, 'enroll'),
    signal,
    item.waitlistLimit,
  );
  ensure(
    result.state === 'conflict' &&
      result.code === 'VERSION_CONFLICT' &&
      result.latest &&
      full(result.latest),
    '未核实版本冲突和最新名单，请重新核对体验课。',
  );
}

async function verifyNotices(item: PublicActivity, signal: AbortSignal) {
  const { items } = await getInbox(signal);
  const own = items.filter((n) => n.activityId === item.id);
  ensure(
    item.participation.status === 'enrolled' &&
      item.location === courts[1] &&
      own.some((n) => n.kind === 'waitlist_promoted') &&
      own.some(
        (n) =>
          n.kind === 'activity_changed' &&
          n.before.location === courts[0] &&
          n.after.location === courts[1],
      ),
    '未核实本场的转正和换场通知，请稍后重试。',
  );
}

async function cancelCourse(item: PublicActivity, signal: AbortSignal) {
  const xu = sessionStorage.getItem('guide:xu:' + item.id);
  ensure(
    xu && item.enrolled === 1 && !item.waitlisted,
    '仅限徐楠一人已报名、无人候补时取消。',
  );
  const [roster, board] = await Promise.all([
    getRawRoster(item.id, signal),
    readBoard(item.id, signal),
  ]);
  const active = roster.entries.filter(
    (e) => e.status === 'enrolled' || e.status === 'waitlisted',
  );
  ensure(
    roster.rev === item.rev &&
      roster.status === 'open' &&
      active.length === 1 &&
      active[0].status === 'enrolled' &&
      active[0].enrollmentId === xu &&
      active[0].nickname === '徐楠' &&
      board.status === 'open' &&
      board.today < item.startTime &&
      board.enrolled === 1 &&
      board.checkedIn === 0,
    '请先撤销签到，并确认本场只有徐楠的这次正式报名。',
  );
  const draft = prepareCancellation(
    item,
    '场地临时检修，本次体验课取消。',
    true,
  );
  const result = await submitManagement(draft, signal);
  if (result.state !== 'saved') throw new Error(result.message);
}

async function move(item: PublicActivity, signal: AbortSignal) {
  const roster = await getRawRoster(item.id, signal);
  const member = roster.entries.find((e) => e.status === 'enrolled');
  ensure(
    roster.rev === item.rev && member && !item.waitlisted,
    '请先完成候补递补。',
  );
  // 按本轮报名编号记住目标场地。重试同一步不再切回，重新报名后可反向演示。
  const key = 'guide:move:' + item.id + ':' + member.enrollmentId;
  const target =
    sessionStorage.getItem(key) ?? courts[item.location === courts[0] ? 1 : 0];
  ensure(courts.includes(target));
  if (target === item.location) return;
  sessionStorage.setItem(key, target);
  const result = await submitManagement(
    prepareEdit(item, { location: target }),
    signal,
  );
  if (result.state !== 'saved') throw new Error(result.message);
}

export async function readCode(id: string): Promise<string> {
  const signal = AbortSignal.timeout(20000);
  await course(id, 'host', signal);
  const { checkinCode } = await readBoard(id, signal);
  ensure(checkinCode, '请先由阿澄生成签到码。');
  return checkinCode;
}

async function attend(
  item: PublicActivity,
  signal: AbortSignal,
  code?: string,
) {
  const agenda = await getAgenda(signal);
  const own = agenda.items.find(
    (s) => s.id === item.id && s.status === 'enrolled',
  );
  ensure(
    own && item.participation.status === 'enrolled',
    '徐楠尚未递补为正式报名者。',
  );
  sessionStorage.setItem('guide:xu:' + item.id, own.enrollmentId);
  if (own.checkedInAt !== null) return;
  ensure(code && /^\d{6}$/.test(code), '请重新读取发起人的签到码。');
  const result = await checkIn(
    item.id,
    own.enrollmentId,
    item.endTime,
    code,
    signal,
  );
  // 仅保留徐楠在本次演示中成功签到的回执，不保存签到码。
  sessionStorage.setItem(
    'guide:arrival:' + item.id,
    own.enrollmentId + ':' + result.checkedInAt,
  );
}

async function manageAttendance(
  action: string,
  id: string,
  signal: AbortSignal,
) {
  const board = await readBoard(id, signal);
  if (action === 'code') {
    if (!board.checkinCode) {
      await requestJson(
        `/api/activities/${id}/checkin-code`,
        (v): v is Record<string, unknown> =>
          isObject(v) &&
          v.activityId === id &&
          typeof v.checkinCode === 'string' &&
          /^\d{6}$/.test(v.checkinCode),
        json('POST', signal),
      );
    }
    return;
  }
  if (!board.items.length) return;
  const key = 'guide:arrival:' + id;
  const receipt = sessionStorage.getItem(key);
  const entry = board.items.find(
    (r) =>
      r.method === 'code' && r.enrollmentId + ':' + r.checkedInAt === receipt,
  );
  ensure(entry, '没有找到徐楠在本次演示中的填码签到记录，已保留原签到。');
  await requestJson(
    `/api/activities/${id}/checkins/${entry.enrollmentId}`,
    (v): v is Record<string, unknown> =>
      isObject(v) &&
      v.enrollmentId === entry.enrollmentId &&
      v.checkedIn === false,
    json('DELETE', signal),
  );
  sessionStorage.removeItem(key);
}

export async function runAction(
  action: string,
  id: string,
  actor: string,
  code?: string,
): Promise<void> {
  ensure(
    roles.has(action) && roles.get(action) === actor,
    '当前身份无法执行这一步。',
  );
  const signal = AbortSignal.timeout(25000);
  const item = await course(id, actor, signal);
  switch (action) {
    case 'bookmark':
      await requestJson(
        `/api/me/bookmarks/${id}`,
        (v): v is Record<string, unknown> =>
          isObject(v) && v.activityId === id && v.bookmarked === true,
        json('PUT', signal),
      );
      return;
    case 'comment': {
      const comments = await listComments(id, signal);
      const row =
        comments.find(
          (c) => !c.parentId && c.content === question && c.canDelete,
        ) ?? (await postComment(id, question, signal));
      sessionStorage.setItem(questionKey(id), row.id);
      return;
    }
    case 'reply': {
      const comments = await listComments(id, signal);
      const parent = comments.find((c) => c.id === questionId(id));
      ensure(
        parent?.canReply && parent.content === question,
        '找不到提问，请从「评论与回复」重新演示。',
      );
      if (
        !comments.some((c) => c.parentId === parent.id && c.content === answer)
      )
        await postComment(id, answer, signal, parent.id);
      return;
    }
    case 'read': {
      const inbox = await getInbox(signal);
      const notice = inbox.items.find(
        (n) => n.activityId === id && n.kind === 'waitlist_promoted',
      );
      ensure(notice, '暂未收到本场递补通知。');
      if (!notice.read) await markInbox(signal, notice.id);
      return;
    }
    case 'race':
      return raceForLastSeat(item, signal);
    case 'notices':
      return verifyNotices(item, signal);
    case 'enroll':
    case 'wait':
    case 'release':
      return registration(action, item, signal);
    case 'move':
      return move(item, signal);
    case 'cancel':
      return cancelCourse(item, signal);
    case 'code':
    case 'undo':
      return manageAttendance(action, id, signal);
    case 'checkin':
      return attend(item, signal, code);
  }
}
