import { mountPanel, type DemoDestination, type DemoState } from './panel';
import { mountGuide } from './guide';
import { setHallTimeOffset } from '../src/pages/discovery/hallTime';

const endpoint = '/api/demo';
const fragment = new URLSearchParams(location.hash.slice(1));
const key = fragment.get('demo-tools');
if (key)
  history.replaceState(history.state, '', location.pathname + location.search);

function reload(action: string, destination?: DemoDestination) {
  let path = location.pathname + location.search;
  if (action === 'reset') {
    try {
      for (const k of Object.keys(sessionStorage)) {
        if (k.startsWith('discovery:') || k === 'liyuan-demo-activity')
          sessionStorage.removeItem(k);
      }
    } catch {
      /* 浏览器禁用了存储 */
    }
    path = '/';
  }
  if (action === 'clock' && location.pathname === '/schedule')
    path = '/schedule';
  if (
    ['lock', 'switch'].includes(action) &&
    /^\/(organizer|login|register|tickets|me)(\/|$)/.test(location.pathname)
  )
    path = '/';
  if (
    ['switch', 'lock', 'reset'].includes(action) &&
    typeof BroadcastChannel === 'function'
  ) {
    const channel = new BroadcastChannel('campus-account');
    channel.postMessage('refresh');
    channel.close();
  }
  // 避免浏览器还原之前账号的筛选、对话框或滚动位置。
  location.replace(destination ?? path);
}
async function boot() {
  let state: DemoState | null = null;
  try {
    if (key) {
      await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'unlock', key }),
        redirect: 'error',
      });
    }
    const result = await fetch(endpoint, {
      cache: 'no-store',
      redirect: 'error',
    });
    if (result.ok) state = await result.json();
  } catch {
    /* 保留原站和面板的重试入口 */
  }
  if (state) setHallTimeOffset(state.offset);
  mountPanel(state, reload);
  if (state?.unlocked && state.ready) mountGuide(state);
  await import('../src/main');
  document.title = '荔园活动站 · 独立演示';
}
void boot();
