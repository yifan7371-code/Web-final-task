import './panel.css';

import { isLesson, type DemoState } from './state';
export type { DemoState } from './state';

type Activity = DemoState['activities'][number];
export type DemoDestination = '/schedule' | '/schedule?view=inbox';
type Operation = {
  action:
    | 'clock'
    | 'roster'
    | 'capacity'
    | 'switch'
    | 'lock'
    | 'unlock'
    | 'reset'
    | 'restoreNotices';
} & Record<string, unknown>;

const minute = 60_000;
const hour = 60 * minute;
const endpoint = '/api/demo';
const selectedKey = 'liyuan-demo-activity';
const atBeijing = (time: number) => new Date(time + 8 * hour).toISOString();
const stamp = (time: number) =>
  atBeijing(time).slice(5, 16).replace('-', '/').replace('T', ' ');
const closeIcon =
  '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 6 12 12m0-12L6 18"/></svg>';
const settingsIcon =
  '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 7h4m6 0h8M3 17h9m6 0h3"/><circle cx="10" cy="7" r="3"/><circle cx="15" cy="17" r="3"/></svg>';

function activeId(activities: Activity[], fallback: string) {
  const route = /^\/(?:organizer|activities|tickets)\/([^/]+)/.exec(
    location.pathname,
  )?.[1];
  const target = new URLSearchParams(location.search).get('activity');
  const lesson = activities.find((a) => isLesson(a.id) && !a.cancelled);
  let recent: string | null = null;
  try {
    recent = sessionStorage.getItem(selectedKey);
  } catch {
    /* 隐私模式下只用当前路径。 */
  }
  return (
    [route, target, recent, lesson?.id, fallback].find((id) =>
      activities.some((a) => a.id === id),
    ) ?? activities[0]?.id
  );
}

function timeStatus(a: Activity, now: number) {
  if (a.cancelled) return '已取消';
  if (now >= a.endTime) return '已结束';
  if (now >= a.startTime) return '进行中';
  const toStart = Math.ceil((a.startTime - now) / minute);
  const left = toStart > 1440 ? '尚未开场' : '距开场 ' + toStart + ' 分钟';
  return left + (toStart <= 60 ? '，候补已截止' : '');
}

// 模板只含固定文本。标题、昵称和接口反馈均通过文本节点显示。
const shell = `
  <div class="demo-strip">
    <strong>演示站</strong>
    <span id="demo-clock-group" hidden><span id="demo-clock-mode"></span><time id="demo-clock"></time></span>
    <span class="demo-scope">演示数据与正式站隔离</span>
    <label id="demo-who" hidden><span>演示用户</span><select aria-label="演示用户" id="demo-identity"></select></label>
    <button type="button" id="demo-notices" aria-haspopup="dialog" aria-controls="demo-sheet" hidden>通知演示</button>
    <button type="button" id="demo-guide" class="demo-solid" hidden>完整演示</button>
    <button type="button" id="demo-open" aria-haspopup="dialog"></button>
  </div>
  <div id="demo-bar-message" role="status" hidden></div>
  <dialog id="demo-sheet" aria-labelledby="demo-title">
    <div class="demo-head"><h2 id="demo-title">演示设置</h2>
      <button type="button" id="demo-close" aria-label="关闭演示设置">${closeIcon}</button>
    </div>
    <div id="demo-body"></div>
    <p id="demo-feedback" role="status" aria-live="polite" hidden></p>
    <div class="demo-actions" id="demo-tools" hidden>
      <button type="button" id="demo-lock" title="锁定工具并退出本次登录">锁定工具并退出</button>
      <button type="button" id="demo-reset" class="demo-danger">重置整个演示站</button>
    </div>
  </dialog>
  <dialog id="demo-confirm" aria-labelledby="demo-prompt" aria-describedby="demo-effect">
    <h2 id="demo-prompt"></h2>
    <p id="demo-effect"></p>
    <div class="demo-actions">
      <button type="button" id="demo-cancel" autofocus>取消</button>
      <button type="button" id="demo-proceed" class="demo-danger">确认</button>
    </div>
  </dialog>`;

const noticeControls = `
  <div class="demo-notice-tools">
    <label>选择演示身份<select id="demo-notice-identity"></select></label>
    <p>查看候补转正、活动变更、活动取消、时间冲突和候补截止五类通知。可以逐条或全部标为已读，也可以从通知跳到日程。</p>
    <div class="demo-pair">
      <button type="button" class="demo-solid" id="demo-notice-inbox">站内通知</button>
      <button type="button" id="demo-notice-week">一周日程</button>
    </div>
    <div class="demo-notice-restore">
      <p id="demo-notice-hint">重新演示时，可将所选身份的 5 条通知样例恢复为 3 条未读、2 条已读。其他通知和日程保持不变。</p>
      <button type="button" id="demo-notice-restore" aria-describedby="demo-notice-hint">恢复样例并查看通知</button>
    </div>
  </div>`;

const controls = `
  <div class="demo-summary">
    <label for="demo-activity">选择活动</label>
    <select id="demo-activity"></select>
    <div class="demo-line">
      <p id="demo-start"></p><a id="demo-detail">查看详情</a>
    </div>
    <p id="demo-counts"></p>
  </div>
  <div class="demo-tabs">
    <button type="button" id="demo-tab-seats" aria-controls="demo-seats" aria-pressed="true">调整人数</button>
    <button type="button" id="demo-tab-time" aria-controls="demo-time" aria-pressed="false">调整时间</button>
  </div>
  <section id="demo-time" aria-labelledby="demo-tab-time" hidden>
    <div class="demo-line">
      <div id="demo-now"></div>
      <button type="button" id="demo-real">恢复真实时间</button>
    </div>
    <div class="demo-speed">
      <button type="button" data-minutes="1">+1 分钟</button>
      <button type="button" data-minutes="20">+20 分钟</button>
      <button type="button" data-minutes="60">+1 小时</button>
    </div>
    <div id="demo-jumps">
      <span id="demo-cutoff"></span>
      <div class="demo-pair">
        <button type="button" id="demo-before">截止前 1 分钟</button>
        <button type="button" id="demo-on">到候补截止点</button>
      </div>
    </div>
    <form id="demo-set-time">
      <label for="demo-target">指定演示时间（北京时间）</label>
      <div class="demo-time-row">
        <input id="demo-target" type="datetime-local" required>
        <button class="demo-solid">应用时间</button>
      </div>
    </form>
    <p>时间调整对整个演示站生效。快进可能清退候补，回拨不会自动恢复已清退的名单。</p>
  </section>
  <section id="demo-seats" aria-labelledby="demo-tab-seats">
    <p id="demo-inactive" hidden></p>
    <div id="demo-live">
      <div class="demo-pair">
        <button type="button" id="demo-clear" class="demo-solid" aria-describedby="demo-preserve">本场清零</button>
        <button type="button" id="demo-extra" aria-describedby="demo-preserve">扩 1 席</button>
      </div>
      <p id="demo-preserve">清零保留本场名额，报名和候补归零。扩容保留原名单，按顺序递补。</p>
      <div class="demo-presets">
        <h3>快速准备</h3>
        <span>正式 1 席 · 候补 2 席</span>
        <div class="demo-speed">
          <button type="button" id="demo-signup" aria-label="准备报名">准备报名<small>报名 0 · 候补 0</small></button>
          <button type="button" id="demo-queue" aria-label="准备候补">准备候补<small>报名 1 · 候补 0</small></button>
          <button type="button" id="demo-promote" aria-label="准备递补">准备递补<small>报名 1 · 候补 1</small></button>
        </div>
        <p id="demo-roles"></p>
        <p id="demo-deadline" hidden>已到候补截止点。请先在「调整时间」里回到截止前。</p>
      </div>
      <h3>自定义名额与人数</h3>
      <div class="demo-pair">
        <label>报名总容量<input id="demo-cap" type="number" inputmode="numeric" min="1" max="50" required></label>
        <label>候补上限<input id="demo-limit" type="number" inputmode="numeric" min="1" max="5" required></label>
      </div>
      <div id="demo-seed">
        <div class="demo-pair">
          <label>已报名人数<input id="demo-enrolled" type="number" inputmode="numeric" min="0" max="50" required></label>
          <label>已候补人数<input id="demo-waiting" type="number" inputmode="numeric" min="0" max="5" required aria-describedby="demo-seat-note"></label>
        </div>
        <p id="demo-seat-note">已报名可填 0，未满员时已候补人数自动归零。</p>
        <div class="demo-pair">
          <button type="button" id="demo-last">留 1 席</button>
          <button type="button" id="demo-full">满员，候补 1 人</button>
        </div>
        <div class="demo-pair">
          <button type="button" id="demo-save">仅保存名额</button>
          <button type="button" class="demo-solid" id="demo-replace">替换本场名单</button>
        </div>
        <p>仅保存名额会保留原报名。要按填入的人数重新安排演示用户，请选「替换本场名单」。</p>
      </div>
    </div>
  </section>`;

export function mountPanel(
  initial: DemoState | null,
  reload: (action: string, destination?: DemoDestination) => void,
) {
  const region = document.createElement('section');
  region.id = 'demo-panel';
  region.setAttribute('aria-label', '演示工具');
  region.innerHTML = shell;
  document.body.prepend(region);
  const get = <T extends HTMLElement = HTMLElement>(id: string) =>
    region.querySelector<T>('#demo-' + id)!;
  const button = (id: string) => get<HTMLButtonElement>(id);
  const input = (id: string) => get<HTMLInputElement>(id);
  const selector = get<HTMLSelectElement>('identity');
  const sheet = get<HTMLDialogElement>('sheet');
  const confirmation = get<HTMLDialogElement>('confirm');
  let state = initial;
  let pending = false;
  let loadId = 0;
  let selected: Activity | undefined;
  const now = () => Date.now() + (state?.offset ?? 0);
  const canOperate = () => !!state?.unlocked && state.ready;

  function message(note = '', error = false) {
    const output = get(sheet.open ? 'feedback' : 'bar-message');
    output.hidden = !note;
    output.classList.toggle('demo-error', error);
    output.textContent = note;
  }

  function updateIdentity(id: string | null) {
    if (!canOperate() || !state) return;
    state.viewer = id;
    selector.replaceChildren(new Option('访客', ''));
    for (const actor of state.people)
      selector.add(new Option(actor.nickname, actor.id));
    if (id && !state.people.some((p) => p.id === id))
      selector.add(new Option('其他账号', id));
    selector.value = id ?? '';
  }

  function tick() {
    const t = now();
    get('clock').textContent = stamp(t);
    get('clock-mode').textContent = state?.offset ? '模拟时间' : '北京时间';
    if (!sheet.open || !get('now')) return;
    get('now').textContent = stamp(t) + ':' + atBeijing(t).slice(17, 19);
    if (!selected) return;
    get('start').textContent = stamp(selected.startTime) + ' 开场';
    get('counts').textContent =
      '报名 ' +
      selected.enrolled +
      '/' +
      selected.capacity +
      '　候补 ' +
      selected.waiting +
      '/' +
      selected.waitlistLimit +
      '　' +
      timeStatus(selected, t);
    const reason = !selected.managed
      ? '仅可调整演示身份发起的活动，请切换活动。'
      : selected.cancelled
        ? '本场已取消，请切换活动。'
        : t >= selected.startTime
          ? '本场已开场，请先调整时间或切换活动。'
          : '';
    get('live').hidden = !!reason;
    get('inactive').hidden = !reason;
    if (get('inactive').textContent !== reason)
      get('inactive').textContent = reason;
    const cutoff = t >= selected.startTime - hour;
    get('deadline').hidden = !cutoff;
    for (const id of ['full', 'queue', 'promote']) button(id).disabled = cutoff;
  }

  function bar() {
    const active = canOperate();
    get('who').hidden = !active;
    button('notices').hidden = !active;
    button('guide').hidden = !active;
    get('clock-group').hidden = !state?.ready;
    get('tools').hidden = !state?.unlocked;
    const open = button('open');
    if (!state) open.textContent = '重新连接演示站';
    else if (!state.unlocked) open.textContent = '解锁演示工具';
    else if (!state.ready) open.textContent = '初始化演示站';
    else open.innerHTML = settingsIcon + '时间与人数';
    updateIdentity(state?.viewer ?? null);
    tick();
  }

  async function postAction(body: Operation): Promise<string | null> {
    const response = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      signal:
        body.action === 'switch' || body.action === 'restoreNotices'
          ? AbortSignal.timeout(20000)
          : undefined,
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (response.ok && result.ok === true) return null;
    return typeof result.error === 'string' && result.error
      ? result.error
      : '未能应用，请刷新后重试。';
  }

  async function execute(body: Operation, destination?: DemoDestination) {
    if (pending) return;
    pending = true;
    selector.disabled = true;
    button('notices').disabled = true;
    button('guide').disabled = true;
    button('open').disabled = true;
    get('body').inert = true;
    get('tools').inert = true;
    button('close').disabled = true;
    message('正在应用…');
    try {
      let error = await postAction(body);
      // 恢复只改所选账号的样例，成功后才切换会话并跳转。
      if (!error && body.action === 'restoreNotices') {
        message('已恢复样例，正在切换演示身份…');
        error = await postAction({ action: 'switch', id: body.id });
        if (error) error = '样例已恢复，切换身份失败。' + error;
      }
      if (!error) {
        reload(destination ? 'switch' : body.action, destination);
        return;
      }
      message(error, true);
    } catch {
      message('暂时无法确认操作结果，请刷新页面核对。', true);
    }
    pending = false;
    selector.disabled = false;
    button('notices').disabled = false;
    button('guide').disabled = false;
    selector.value = state?.viewer ?? '';
    button('open').disabled = false;
    get('body').inert = false;
    get('tools').inert = false;
    button('close').disabled = false;
  }

  function confirmAction(
    title: string,
    effect: string,
    action: Operation,
    confirm = '确认替换',
  ) {
    get('prompt').textContent = title;
    get('effect').textContent = effect;
    button('proceed').textContent =
      action.action === 'reset' ? '确认重置' : confirm;
    button('proceed').onclick = () => {
      confirmation.close();
      void execute(action);
    };
    confirmation.showModal();
  }
  function showTime(show: boolean) {
    get('time').hidden = !show;
    get('seats').hidden = show;
    button('tab-time').setAttribute('aria-pressed', String(show));
    button('tab-seats').setAttribute('aria-pressed', String(!show));
    message();
  }

  function names(a: Activity) {
    return [0, 1].map(
      (i) =>
        state?.people.find((p) => p.id === a.candidates[i])?.nickname ??
        '补位同学',
    );
  }

  function syncWaiting() {
    const enrolled = input('enrolled').valueAsNumber;
    const capacity = input('cap').valueAsNumber;
    const waiting = input('waiting');
    if (enrolled < capacity) waiting.value = '0';
    waiting.disabled = enrolled < capacity;
  }

  function renderSelected() {
    const id = get<HTMLSelectElement>('activity').value;
    selected = state?.activities.find((a) => a.id === id);
    if (!selected) return;
    get<HTMLAnchorElement>('detail').href =
      '/activities/' + encodeURIComponent(id);
    input('cap').value = String(selected.capacity);
    input('limit').value = String(selected.waitlistLimit);
    input('enrolled').value = String(selected.enrolled);
    input('waiting').value = String(selected.waiting);
    syncWaiting();
    button('extra').disabled = selected.capacity >= 50;
    if (selected.managed) {
      const [first, next] = names(selected);
      get('roles').textContent =
        '准备候补时，' +
        first +
        ' 占满唯一名额。准备递补时，再让' +
        next +
        ' 排候补第 1 位。';
    }
    get('jumps').hidden = selected.cancelled;
    get('cutoff').textContent = stamp(selected.startTime - hour) + ' 候补截止';
    message();
    tick();
  }

  function confirmRoster(
    a: Activity,
    capacity: number,
    waitLimit: number,
    enrolled: number,
    waiting: number,
    title = '替换本场名单',
  ) {
    if (!a.managed || a.cancelled || now() >= a.startTime) return;
    if (waiting > 0 && (enrolled < capacity || now() >= a.startTime - hour)) {
      message('仅在满员且距开场超过 60 分钟时可预设候补。', true);
      return;
    }
    const clear = title === '本场清零';
    const [first, next] = names(a);
    const roles = !enrolled
      ? ''
      : first +
        ' 已报名' +
        (waiting
          ? '，' + next + ' 候补第 1 位'
          : enrolled > 1
            ? '，' + next + ' 也已报名'
            : '') +
        '。';
    confirmAction(
      title + '？',
      '《' +
        a.title +
        '》' +
        (clear ? '保留原名额，' : '将调整为') +
        '报名 ' +
        enrolled +
        '/' +
        capacity +
        '，候补 ' +
        waiting +
        '/' +
        waitLimit +
        '。' +
        roles +
        '仅清除本场原有报名、候补、签到记录、签到码和相关通知。其他活动不变。',
      { action: 'roster', id: a.id, capacity, waitLimit, enrolled, waiting },
      clear ? '确认清零' : '确认替换',
    );
  }

  function updateSeats(replace: boolean) {
    const a = selected;
    if (!a?.managed) return;
    if (replace) syncWaiting();
    const fields = replace
      ? ['cap', 'limit', 'enrolled', 'waiting']
      : ['cap', 'limit'];
    if (fields.some((field) => !input(field).reportValidity())) return;
    const capacity = input('cap').valueAsNumber;
    const waitLimit = input('limit').valueAsNumber;
    const enrolled = replace ? input('enrolled').valueAsNumber : a.enrolled;
    const waiting = replace ? input('waiting').valueAsNumber : a.waiting;
    if (capacity < enrolled || waiting > waitLimit) {
      message('名额不能低于已报名人数，候补上限不能低于已候补人数。', true);
      return;
    }
    if (!replace) {
      void execute({ action: 'capacity', id: a.id, capacity, waitLimit });
      return;
    }
    confirmRoster(a, capacity, waitLimit, enrolled, waiting);
  }

  function setPreset(full: boolean) {
    if (!input('cap').reportValidity()) return;
    input('enrolled').value = String(
      input('cap').valueAsNumber - (full ? 0 : 1),
    );
    input('waiting').value = full ? '1' : '0';
    syncWaiting();
    message('人数已填入，点「替换本场名单」确认。');
  }

  function bindTime() {
    for (const b of region.querySelectorAll<HTMLButtonElement>(
      '[data-minutes]',
    )) {
      b.onclick = () =>
        void execute({ action: 'clock', minutes: Number(b.dataset.minutes) });
    }
    button('before').onclick = () =>
      selected &&
      void execute({ action: 'clock', at: selected.startTime - hour - minute });
    button('on').onclick = () =>
      selected &&
      void execute({ action: 'clock', at: selected.startTime - hour });
    button('real').onclick = () =>
      void execute({ action: 'clock', real: true });
    input('target').value = atBeijing(now()).slice(0, 16);
    get('set-time').onsubmit = (event) => {
      event.preventDefault();
      const at = Date.parse(input('target').value + '+08:00');
      if (!Number.isFinite(at))
        return message('请选择有效的日期和时间。', true);
      void execute({ action: 'clock', at });
    };
  }

  function renderControls(data: DemoState) {
    get('body').innerHTML = controls;
    const activities = get<HTMLSelectElement>('activity');
    for (const a of data.activities) activities.add(new Option(a.title, a.id));
    const id = activeId(data.activities, data.ball);
    if (id) activities.value = id;
    activities.onchange = () => {
      try {
        sessionStorage.setItem(selectedKey, activities.value);
      } catch {
        /* 允许禁用本地存储。 */
      }
      renderSelected();
    };
    get('jumps').hidden = !id;
    get('activity').parentElement!.hidden = !id;
    button('tab-seats').disabled = !id;
    button('tab-time').onclick = () => showTime(true);
    button('tab-seats').onclick = () => showTime(false);
    showTime(!id);
    bindTime();
    input('cap').oninput = syncWaiting;
    input('enrolled').oninput = syncWaiting;
    button('clear').onclick = () => {
      const a = selected;
      if (a) confirmRoster(a, a.capacity, a.waitlistLimit, 0, 0, '本场清零');
    };
    button('signup').onclick = () =>
      selected && confirmRoster(selected, 1, 2, 0, 0, '准备报名');
    button('queue').onclick = () =>
      selected && confirmRoster(selected, 1, 2, 1, 0, '准备候补');
    button('promote').onclick = () =>
      selected && confirmRoster(selected, 1, 2, 1, 1, '准备递补');
    button('save').onclick = () => updateSeats(false);
    button('extra').onclick = () =>
      selected?.managed &&
      void execute({
        action: 'capacity',
        id: selected.id,
        capacity: selected.capacity + 1,
        waitLimit: selected.waitlistLimit,
      });
    button('last').onclick = () => setPreset(false);
    button('full').onclick = () => setPreset(true);
    button('replace').onclick = () => updateSeats(true);
    renderSelected();
    tick();
  }

  function unlockForm() {
    get('title').textContent = '解锁演示工具';
    get('body').innerHTML = `
      <form id="demo-unlock">
        <label>演示密钥<input type="password" id="demo-key" required autocomplete="off" maxlength="256"></label>
        <p>仅供演示人员使用。请勿输入个人账号密码。</p>
        <button class="demo-solid">解锁</button>
      </form>`;
    get('unlock').onsubmit = (event) => {
      event.preventDefault();
      const key = input('key').value;
      input('key').value = '';
      void execute({ action: 'unlock', key });
    };
    input('key').focus();
  }

  function openNotices() {
    if (
      pending ||
      !state?.unlocked ||
      !state.ready ||
      button('guide').disabled ||
      region.classList.contains('walk-running')
    )
      return;
    ++loadId;
    selected = undefined;
    get('title').textContent = '通知演示';
    button('close').setAttribute('aria-label', '关闭通知演示');
    get('tools').hidden = true;
    get('body').innerHTML = noticeControls;
    const who = get<HTMLSelectElement>('notice-identity');
    for (const actor of state.people)
      who.add(new Option(actor.nickname, actor.id));
    who.value = state.people.find((p) => p.id === state?.viewer)?.id ?? 'liu';
    const inbox = '/schedule?view=inbox';
    button('notice-inbox').onclick = () =>
      void execute({ action: 'switch', id: who.value }, inbox);
    button('notice-week').onclick = () =>
      void execute({ action: 'switch', id: who.value }, '/schedule');
    button('notice-restore').onclick = () =>
      void execute({ action: 'restoreNotices', id: who.value }, inbox);
    message();
    sheet.showModal();
    message();
    who.focus();
  }

  async function openSheet() {
    if (!state) {
      reload('retry');
      return;
    }
    const id = ++loadId;
    selected = undefined;
    button('close').setAttribute('aria-label', '关闭演示设置');
    get('title').textContent = '演示设置';
    get('body').replaceChildren();
    get('tools').hidden = true;
    message();
    sheet.showModal();
    message();
    if (!state.unlocked) {
      unlockForm();
      return;
    }
    message('正在读取演示数据…');
    try {
      const response = await fetch(endpoint, {
        cache: 'no-store',
        credentials: 'same-origin',
        redirect: 'error',
      });
      if (!response.ok) throw Error();
      const latest: DemoState = await response.json();
      if (id !== loadId || !sheet.open) return;
      state = latest;
      bar();
      message();
      if (!latest.unlocked) unlockForm();
      else if (!latest.ready) {
        get('body').innerHTML =
          '<p>本次演示尚未初始化。开始后会生成预置活动与专用演示账号。</p>';
      } else renderControls(latest);
      button('reset').textContent = latest.ready
        ? '重置整个演示站'
        : '初始化演示站';
    } catch {
      if (id !== loadId || !sheet.open) return;
      get('tools').hidden = true;
      message('读取失败。请关闭设置后重试，或刷新页面。', true);
    }
  }

  selector.onchange = () =>
    void execute({ action: 'switch', id: selector.value || null });
  window.addEventListener('demo:viewer', (event) => {
    const id = (event as CustomEvent).detail;
    if (id === null || typeof id === 'string') updateIdentity(id);
  });
  button('notices').onclick = openNotices;
  button('open').onclick = () => void openSheet();
  button('close').onclick = () => sheet.close();
  button('cancel').onclick = () => confirmation.close();
  button('lock').onclick = () => void execute({ action: 'lock' });
  button('reset').onclick = () => {
    if (!state?.ready) {
      void execute({ action: 'reset' });
      return;
    }
    confirmAction(
      '重置整个演示站？',
      '如果只想清空一场，请取消后选「本场清零」。全站重置会让所有演示用户退出登录，并清除新增账号、活动、报名、候补、签到、评论、收藏与通知。活动、账号与时间恢复初始设置。正式站不受影响。',
      { action: 'reset' },
    );
  };
  sheet.oncancel = (event) => {
    if (pending) event.preventDefault();
  };
  sheet.onclose = () => {
    get('body').replaceChildren();
    get('feedback').hidden = true;
    selected = undefined;
  };
  bar();
  window.setInterval(tick, 1000);
}
