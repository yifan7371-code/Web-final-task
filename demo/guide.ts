import './guide.css';
import {
  runAction,
  readCode,
  openRevision,
  questionId,
  resetRehearsal,
} from './guideActions';
import { isLesson, type DemoState } from './state';

type Step = {
  title: string;
  text: string;
  role: string;
  path: string;
  target: string;
  action?: string;
};
type Play = {
  id: string;
  index: number;
  automatic: boolean;
  cancel: boolean;
  seconds: number;
  revision: number;
};
const saveKey = 'liyuan:walkthrough:v3';
const names: Record<string, string> = {
  '': '访客',
  li: '李本灏',
  xu: '徐楠',
  host: '阿澄',
  xiaoman: '小满',
  ahe: '阿禾',
  liu: '柳一帆',
};
const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.querySelector<T>('#' + id)!;
const button = (id: string) => el<HTMLButtonElement>('walk-' + id);

// 每一步都展示原来的业务页面。需要写入时，在该角色的真实演示会话中调用业务接口。
function script(id: string, includeCancel: boolean, conflict: string) {
  const detail = '/activities/' + id;
  const manage = '/organizer/' + id;
  const desk = manage + '/checkin';
  const week = '/schedule?activity=' + id;
  const inbox = '/schedule?view=inbox';
  const forThisLesson = ':has(a[href="' + detail + '"])';
  const card = '.week-event' + forThisLesson;
  const thread =
    '.comment-thread[data-comment-id="' +
    CSS.escape(questionId(id) ?? '') +
    '"]';
  const notice = (kind: string) =>
    '.notice-item[aria-label*=" · ' + kind + ' · "]' + forThisLesson;
  const list: Step[] = [];
  function step(
    title: string,
    text: string,
    role: string,
    path: string,
    target: string,
    action?: string,
  ) {
    list.push({ title, text, role, path, target, action });
  }
  step(
    '注册与登录',
    '先看注册规则和登录入口。下一步直接使用已有演示账号。',
    '',
    '/register',
    '.account-sheet',
  );
  step(
    '个人中心',
    '查看个人入口、昵称和密码设置。演示过程不会改动密码。',
    'host',
    '/me',
    '.profile-layout',
  );
  step(
    '发布活动',
    '从发布页查看封面、场地、人数和签到设置。接下来使用已建好的体验课。',
    'host',
    '/organizer/new',
    '.host-editor',
  );
  step(
    '活动设置',
    '体验课设 1 个正式名额、2 个候补名额，开启六位码签到。',
    'host',
    manage + '/edit',
    '.signup-choice',
  );
  step(
    '发现活动',
    '看看时间、类别和余位筛选。体验课开场前还有一个名额。',
    'li',
    '/',
    '.hall-results',
  );
  step(
    '场馆地图',
    '查看场馆分布，东区篮球场对应投篮体验课。',
    'li',
    '/?view=map',
    '.venue-map',
  );
  step(
    '我的收藏',
    '李本灏收藏了投篮体验课。收藏不占名额。',
    'li',
    '/?view=bookmarks',
    'a[href="' + detail + '"]',
    'bookmark',
  );
  if (conflict)
    step(
      '报名冲突',
      names[conflict] +
        '已报名同一时段的另一场活动，有余位也不能重复占用时间。',
      conflict,
      detail,
      '.public-seats',
    );
  step(
    '活动讨论',
    '李本灏在评论区询问是否需要带球。',
    'li',
    detail,
    thread,
    'comment',
  );
  step(
    '发起人回复',
    '阿澄在原评论下回复。其他同学打开活动详情也能看到答复。',
    'host',
    detail,
    thread,
    'reply',
  );
  step(
    '报名成功',
    '李本灏取得唯一的名额。下一步让徐楠用报名之前的旧版本提交。',
    'li',
    detail,
    '.public-seats',
    'enroll',
  );
  step(
    '抢位冲突',
    '服务器拒绝了徐楠的旧版本报名。刷新后余位为 0，是否候补由本人决定。',
    'xu',
    detail,
    '.public-participation .control-group button',
    'race',
  );
  step(
    '加入候补',
    '徐楠主动加入候补，排在第 1 位。',
    'xu',
    detail,
    '.public-seats',
    'wait',
  );
  step(
    '候补周表',
    '周表显示候补顺位。此时还没有正式活动票。',
    'xu',
    week,
    card,
  );
  step(
    '名单与分享',
    '阿澄核对报名和候补名单。分享海报上的二维码打开活动详情。',
    'host',
    manage,
    '.manage-columns',
  );
  step(
    '退出与递补',
    '李本灏退出，系统把空位给排在第一位的徐楠。',
    'li',
    detail,
    '.public-seats',
    'release',
  );
  step(
    '候补转正通知',
    '徐楠收到转正通知，日程入口出现未读角标。',
    'xu',
    inbox,
    notice('候补转正'),
  );
  step(
    '标为已读',
    '将这条转正通知标为已读，其他消息保留原状态。',
    'xu',
    inbox,
    notice('候补转正') + '.read',
    'read',
  );
  step(
    '正式活动票',
    '正式报名后可以查看本人活动票，点击导出日历可保存 .ics 文件。',
    'xu',
    '/tickets/' + id,
    '.participant-ticket',
  );
  step(
    '变更场地',
    '阿澄把体验课从 1 号场改到 2 号场，正式报名仍然有效。',
    'host',
    manage,
    '.manage-columns',
    'move',
  );
  step(
    '场地变更通知',
    '徐楠先收到候补转正通知，再收到换场通知。对照 1 号场和 2 号场，下一步看周表。',
    'xu',
    inbox,
    notice('活动变更') + ' .notice-diff',
    'notices',
  );
  step(
    '换场周表',
    '徐楠的周表已更新为东区篮球场 2 号场，报名仍然有效。',
    'xu',
    week,
    card + '.enrolled',
  );
  step(
    '发起签到',
    '阿澄生成六位签到码。也可以由发起人手动点到。',
    'host',
    desk,
    '.code-display strong',
    'code',
  );
  step(
    '参与者签到',
    '徐楠用刚生成的六位码完成签到。页面显示实际到场时间。',
    'xu',
    detail,
    '.arrival-badge',
    'checkin',
  );
  step(
    '签到周表',
    '日程卡片从已报名更新为已签到，活动票仍然有效。',
    'xu',
    week,
    card,
  );
  step(
    '现场核对',
    '发起人看到 1 人报名、1 人到场。已有有效签到时不能直接改期。',
    'host',
    desk,
    '.roll-count',
  );
  step(
    '撤销签到',
    '阿澄撤销刚才的签到。到场人数归零，徐楠仍保留正式名额。',
    'host',
    desk,
    '.roll-count',
    'undo',
  );
  if (includeCancel) {
    step(
      '取消体验课',
      '阿澄取消本场。活动停止报名，已有记录保留在历史中。',
      'host',
      manage,
      '.small-warning',
      'cancel',
    );
    step(
      '取消通知',
      '徐楠收到取消原因。下次从头演示时会单独恢复这场体验课。',
      'xu',
      inbox,
      notice('活动取消') + ' .notice-reason',
    );
  } else
    step(
      '报名仍然有效',
      '徐楠的周表回到已报名。可再次签到，或重新准备本场。',
      'xu',
      week,
      card,
    );
  return list;
}

const markup = `
<dialog id="walk-setup" aria-labelledby="walk-heading">
 <div class="walk-head"><h2 id="walk-heading">完整演示</h2><button type="button" id="walk-close" aria-label="关闭完整演示">✕</button></div>
 <div class="walk-content">
   <div class="walk-court">
     <div><strong>投篮体验课</strong><span>东区篮球场　·　1 个名额，2 个候补</span></div>
     <svg viewBox="0 0 122 103" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2">
     <path d="M6 6h110v114H6z M42 6v47h38V6 M53 17h16"/><circle cx="61" cy="23" r="5"/><circle cx="61" cy="53" r="19"/><path d="M14 6v30a47 47 0 0 0 94 0V6"/></g></svg>
   </div>
   <div class="walk-line"><b>阿澄</b> 发起与签到 <i></i> <b>李本灏</b> 报名退出 <i></i> <b>徐楠</b> 候补转正</div>
   <div class="walk-grid">
    <label>从哪里开始<select id="walk-from">
     <option value="all">完整流程</option><option value="comment">评论与回复</option><option value="enroll">空场报名</option>
     <option value="race">抢最后一席</option>
     <option value="wait">加入候补</option><option value="release">退出与转正</option>
     <option value="notices">通知与周表</option>
     <option value="code">现场签到</option>
    </select></label>
    <label>每步停留<select id="walk-delay"><option value="4">4 秒</option><option value="7" selected>7 秒</option><option value="12">12 秒</option><option value="20">20 秒</option></select></label>
   </div>
   <div class="walk-steps" id="walk-outline"></div>
   <label class="walk-option"><input id="walk-cancel" type="checkbox" checked>最后演示取消活动及通知</label>
   <p>开始会重新开放这场体验课，按起点重建报名和候补，清除本场签到、签到码及相关通知。演示会用专用账号实际操作，其他场次不重置。</p>
   <p id="walk-alert" role="alert" hidden></p>
   <div class="walk-start"><button type="button" id="walk-manual">逐步演示</button><button type="button" id="walk-auto" class="demo-solid">▶　自动播放</button></div>
 </div>
</dialog>
<section id="walk-stage" aria-label="演示进度" hidden>
  <div class="walk-bar">
   <div class="walk-copy"><div class="walk-caption"><span id="walk-count"></span><strong id="walk-title"></strong><span id="walk-person"></span></div>
   <div id="walk-note" role="status"></div></div>
   <div class="walk-buttons"><button type="button" id="walk-play">暂停</button><button type="button" id="walk-next">下一步</button><button type="button" id="walk-exit">结束</button></div>
  </div>
  <div id="walk-progress"></div>
</section>`;

async function demo(body?: Record<string, unknown>) {
  const response = await fetch('/api/demo', {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    redirect: 'error',
    credentials: 'same-origin',
    signal: AbortSignal.timeout(20000),
    ...(body
      ? {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {}),
  });
  const data = await response.json();
  if (!response.ok || data.ok === false)
    throw new Error(data.error || '请重新打开演示入口。');
  return data as DemoState;
}
function lesson(state: DemoState) {
  const a = state.activities.find(
    (a) =>
      isLesson(a.id) &&
      a.title === '投篮体验课' &&
      a.owner === 'host' &&
      a.checkInEnabled,
  );
  if (!a) throw new Error('未找到投篮体验课，请重新解锁并核对演示数据。');
  return a;
}
type Progress = Play & { conflict: string };
function journey(s: Progress) {
  return script(s.id, s.cancel, s.conflict);
}
function load(state: DemoState): Progress | null {
  try {
    const saved: Progress = JSON.parse(
      sessionStorage.getItem(saveKey) || 'null',
    );
    if (
      !saved ||
      saved.revision !== state.revision ||
      lesson(state).id !== saved.id ||
      ![4, 7, 12, 20].includes(saved.seconds) ||
      !['', 'xiaoman', 'ahe', 'liu'].includes(saved.conflict)
    )
      return null;
    const step = journey(saved)[saved.index];
    if (!step || (state.viewer || '') !== step.role) return null;
    if (step.path !== location.pathname + location.search)
      saved.automatic = false;
    return saved;
  } catch {
    return null;
  }
}
function persist(p: Progress) {
  sessionStorage.setItem(saveKey, JSON.stringify(p));
}
function errorText(error: unknown) {
  return error instanceof Error && /[\u4e00-\u9fa5]/.test(error.message)
    ? error.message
    : '网络暂时没有响应，请核对页面后重试。';
}
function findStart(steps: Step[], from: string) {
  return from === 'all' ? 0 : steps.findIndex((s) => s.action === from);
}
export function mountGuide(state: DemoState) {
  const panel = el('demo-panel');
  panel.insertAdjacentHTML('beforeend', markup);
  const setup = el<HTMLDialogElement>('walk-setup');
  const from = el<HTMLSelectElement>('walk-from');
  const cancel = el<HTMLInputElement>('walk-cancel');
  const stage = el('walk-stage');
  const note = el('walk-note');
  const warning = el('walk-alert');
  let play = load(state);
  let busy = false,
    timer = 0;
  const stopTimer = () => window.clearTimeout(timer);
  const lock = (value: boolean) => {
    busy = value;
    for (const id of ['auto', 'manual', 'close', 'play', 'next', 'exit'])
      button(id).disabled = value;
    for (const id of ['demo-identity', 'demo-open', 'demo-guide'])
      el<HTMLButtonElement>(id).disabled = value;
  };
  function pause() {
    stopTimer();
    if (play && !busy) {
      play.automatic = false;
      persist(play);
      button('play').textContent = '继续播放';
    }
  }
  function outline() {
    const steps = script('', cancel.checked, 'xiaoman');
    const first = findStart(steps, from.value);
    const focus = el('walk-outline');
    focus.replaceChildren();
    for (const [key, title] of [
      ['all', '账号、发布与发现'],
      ['comment', '同学提问与发起人回复'],
      ['enroll', '报名、抢位冲突与候补名单'],
      ['release', '递补、通知与活动票'],
      ['move', '换场、签到与撤销'],
      ['cancel', '取消与通知'],
    ]) {
      const index = findStart(steps, key);
      if (index < first) continue;
      const row = document.createElement('div');
      row.textContent = title;
      focus.append(row);
    }
    const startLabels: Record<string, string> = {
      race: '旧版本抢位、候补与名单',
      wait: '候补与名单',
      notices: '转正与换场通知、周表、签到与撤销',
      code: '发码、签到与撤销',
    };
    const title = startLabels[from.value];
    if (title)
      focus.prepend(
        Object.assign(document.createElement('div'), { textContent: title }),
      );
  }
  function showStart() {
    if (busy) return;
    pause();
    outline();
    warning.hidden = true;
    setup.showModal();
  }
  async function enter(session: Progress, idx: number, viewer: string | null) {
    const step = journey(session)[idx];
    async function switchTo(role: string) {
      if ((viewer || '') !== role) {
        await demo({ action: 'switch', id: role || null });
        viewer = role || null;
      }
    }
    let code: string | undefined;
    if (step.action === 'checkin') {
      await switchTo('host');
      code = await readCode(session.id);
    }
    await switchTo(step.role);
    if (step.action) await runAction(step.action, session.id, step.role, code);
    session.index = idx;
    persist(session);
    location.replace(step.path);
  }
  async function begin(automatic: boolean) {
    if (busy) return;
    warning.hidden = false;
    warning.textContent = '正在准备体验课…';
    lock(true);
    const start = from.value;
    try {
      const current = await demo();
      const course = lesson(current);
      const id = course.id;
      sessionStorage.setItem('liyuan-demo-activity', id);
      sessionStorage.removeItem(saveKey);
      sessionStorage.removeItem('discovery:li');
      resetRehearsal(id);
      const hasQueue = ['release', 'notices', 'code'].includes(start);
      await demo({
        action: 'lesson',
        id,
        capacity: 1,
        waitLimit: 2,
        enrolled: start === 'wait' || hasQueue ? 1 : 0,
        waiting: hasQueue ? 1 : 0,
      });
      const fresh = await demo();
      // 重新开放过期场次时，实际开场日可能改变，以本轮时间核对撞期身份。
      const prepared = lesson(fresh);
      const conflict =
        ['xiaoman', 'ahe', 'liu'].find(
          (p) => !prepared.candidates.includes(p),
        ) || '';
      const session: Progress = {
        index: 0,
        id,
        seconds: Number(el<HTMLSelectElement>('walk-delay').value),
        automatic,
        cancel: cancel.checked,
        revision: fresh.revision,
        conflict,
      };
      const idx = findStart(journey(session), start);
      if (start === 'race') {
        await demo({ action: 'switch', id: 'li' });
        await runAction('enroll', id, 'li');
        await enter(session, idx, 'li');
      } else if (start === 'notices' || start === 'code') {
        await demo({ action: 'switch', id: 'li' });
        await runAction('release', id, 'li');
        await demo({ action: 'switch', id: 'host' });
        await runAction('move', id, 'host');
        await enter(session, idx, 'host');
      } else await enter(session, idx, fresh.viewer);
    } catch (e) {
      lock(false);
      warning.textContent = errorText(e);
    }
  }
  async function advance() {
    if (!play || busy) return;
    stopTimer();
    lock(true);
    const steps = journey(play);
    if (play.index === steps.length - 1) {
      lock(false);
      showStart();
      return;
    }
    note.textContent = '正在切换到「' + steps[play.index + 1].title + '」…';
    try {
      const s = await demo();
      if (
        !s.unlocked ||
        s.revision !== play.revision ||
        lesson(s).id !== play.id
      )
        throw new Error('演示场次已调整，请重新开始。');
      await enter(play, play.index + 1, s.viewer);
    } catch (e) {
      lock(false);
      pause();
      note.textContent =
        errorText(e) + ' 可点下一步重试，或点完整演示重新准备。';
    }
  }
  // 等真实页面加载后才开始计时。页面进入后台、切换账号或打开人数面板时暂停。
  function schedule() {
    stopTimer();
    if (!play || busy || !play.automatic || document.hidden || setup.open)
      return;
    timer = window.setTimeout(() => void advance(), play.seconds * 1000);
  }
  function render(p: Progress) {
    const steps = journey(p),
      step = steps[p.index],
      last = p.index === steps.length - 1;
    if (last) p.automatic = false;
    panel.classList.add('walk-running');
    stage.hidden = false;
    el('walk-count').textContent = p.index + 1 + ' / ' + steps.length;
    el('walk-title').textContent = step.title;
    el('walk-person').textContent = names[step.role];
    const previous = openRevision(p.id);
    note.textContent =
      step.action === 'race' && previous
        ? `徐楠按版本 ${previous} 报名，收到 409 VERSION_CONFLICT。已刷新到版本 ${previous + 1}，余位为 0，是否候补由本人决定。`
        : step.text;
    el('walk-progress').style.width =
      ((p.index + 1) / steps.length) * 100 + '%';
    button('play').hidden = last;
    button('play').textContent = p.automatic ? '暂停' : '继续播放';
    button('next').textContent = last ? '再演一次' : '下一步';
    const time = Date.now();
    const ready = () => {
      if (!play || busy) return;
      const target = document.querySelector<HTMLElement>('main ' + step.target);
      if (!target && Date.now() - time < 18000) {
        window.setTimeout(ready, 120);
        return;
      }
      if (!target) {
        pause();
        note.textContent = '还没看到本步内容，请核对网络后刷新页面。';
        return;
      }
      const rect = target.getBoundingClientRect();
      if (
        rect.top > window.innerHeight * 0.55 ||
        rect.top < panel.offsetHeight
      ) {
        window.scrollBy({
          top: rect.top - panel.offsetHeight - 32,
          behavior: 'instant',
        });
      }
      schedule();
    };
    window.setTimeout(ready, 200);
  }
  from.onchange = outline;
  cancel.onchange = outline;
  el('demo-guide').onclick = showStart;
  button('close').onclick = () => setup.close();
  setup.oncancel = (e) => {
    if (busy) e.preventDefault();
  };
  button('auto').onclick = () => void begin(true);
  button('manual').onclick = () => void begin(false);
  button('next').onclick = () => void advance();
  button('play').onclick = () => {
    if (!play || busy) return;
    if (play.automatic) {
      pause();
      return;
    }
    play.automatic = true;
    persist(play);
    button('play').textContent = '暂停';
    schedule();
  };
  button('exit').onclick = () => {
    stopTimer();
    play = null;
    sessionStorage.removeItem(saveKey);
    stage.hidden = true;
    panel.classList.remove('walk-running');
  };
  el('demo-open').addEventListener('click', pause);
  el('demo-identity').addEventListener('change', () => {
    stopTimer();
    sessionStorage.removeItem(saveKey);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopTimer();
    else schedule();
  });
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (e.target instanceof Element && !panel.contains(e.target)) pause();
    },
    true,
  );
  if (play) render(play);
}
