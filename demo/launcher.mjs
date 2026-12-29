// 只生成操作员本机入口。永远不写入公开的 site 产物。
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shareCode } from '../src/pages/hosting/shareCode.ts';
const dir = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../.local/demo-release',
);
const local = 'http://127.0.0.1:8937/';
const web = 'https://campus-demo-yf7371.pages.dev/';
async function privateUrl(origin, name) {
  const key = await readFile(join(dir, name + '.key'), 'utf8');
  if (!/^[a-zA-Z0-9_-]{32}$/.test(key)) throw Error('请先生成演示密钥。');
  return origin + '#demo-tools=' + key;
}
function write(name, data) {
  return writeFile(join(dir, name), data, { mode: 0o600 });
}
const head =
  '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1"><title>荔园活动站 · 演示入口</title>';
const localURL = await privateUrl(local, 'local');
await write(
  'local.html',
  head +
    '<p><a href="' +
    localURL +
    '">打开本机演示</a></p><script>location.replace(' +
    JSON.stringify(localURL) +
    ')</script></html>',
);
const cmd =
  '@echo off\r\nsetlocal\r\ncd /d "%~dp0..\\.."\r\n"' +
  process.execPath +
  '" demo/start.mjs ';
for (const [file, mode] of [
  ['启动本机演示.cmd', 'open'],
  ['停止本机演示.cmd', 'stop'],
]) {
  await write(file, cmd + mode + '\r\nif errorlevel 1 pause\r\n');
}
if (process.argv.includes('--local-only')) process.exit(0);
const online = await privateUrl(web, 'online');
const qr = shareCode(online);
if (!qr) throw Error('演示链接过长');
let path = '';
qr.forEach((row, y) =>
  row.forEach((bit, x) => {
    if (bit) path += 'M' + (x + 4) + ' ' + (y + 4) + 'h1v1h-1z';
  }),
);
await write(
  '打开独立演示站.html',
  head +
    `
<style>
*{box-sizing:border-box}body{margin:auto;padding:clamp(24px,8vh,90px) 24px 36px;max-width:600px;background:#f8f9f7;color:#192b27;font:16px/1.7 system-ui,"Microsoft YaHei",sans-serif}header{color:#336257;font-weight:600}header b{display:inline-block;background:#e67738;width:9px;height:9px;border-radius:50%;margin:0 8px 2px 0}h1{font-size:clamp(29px,6vw,39px);line-height:1.3;margin:22px 0 14px}p{margin:0 0 24px;color:#52625f}a{color:#164b3c}a.go{display:block;background:#164536;color:white;padding:12px;border-radius:12px;text-decoration:none;text-align:center;font-weight:600}details{border-bottom:1px solid #d8e0db}summary{cursor:pointer;font-weight:600;padding:18px 0}svg{display:block;width:min(100%,294px);margin:4px auto 22px;background:white}small{display:block;margin-top:25px;line-height:1.9;color:#61716d}button{background:white;color:#124633;border:1px solid #c6d6ce;font:inherit;padding:6px 14px;border-radius:9px;cursor:pointer;margin:0 0 20px}a:focus-visible,button:focus-visible,summary:focus-visible{outline:3px solid #398776;outline-offset:3px}
</style><body>
<header><b></b>荔园活动站　/　答辩专用</header>
<h1>打开独立演示站</h1>
<p>解锁后点顶部「通知演示」，可直接查看五类站内通知。选「完整演示」可逐步讲解或自动播放投篮体验课，系统会帮你切换角色。</p>
<a class="go" id="enter" href="${online}">打开并解锁公网演示站　↗</a>
<details><summary>查看通知和日程</summary>
<p>点「通知演示」，选择柳一帆、徐楠、李本灏、阿澄、小满或阿禾，点「站内通知」。每人都有候补转正、活动变更、时间冲突、活动取消和候补截止五类样例。</p>
<p>从「时间冲突」通知点「查看日程」，直接打开活动所在周。绿色实线显示正式报名，黄色虚线显示候补顺位。</p>
<p>标为已读后，观察未读角标的变化。点「恢复样例并查看通知」可将所选身份的 5 条样例恢复为 3 条未读、2 条已读。其他通知和日程保持不变。</p>
</details>
<details><summary>汇报顺序与中途重演</summary>
<p>默认完整演练共 29 步。李本灏收藏活动并提问，阿澄在原评论下回复。接着李本灏抢到最后一席，徐楠从旧页面报名失败，刷新后主动候补。李本灏退出后，徐楠转正并收到通知。最后看活动票、换场通知、周表、签到和撤销。</p>
<p>若希望最后保留活动，取消勾选「最后演示取消活动及通知」。在「从哪里开始」可直接选「抢最后一席」「通知与周表」或「现场签到」等环节。</p>
<p>想亲手操作时，点「时间与人数」，选投篮体验课，点「本场清零」或「准备报名」。从演示用户中选李本灏报名，再让徐楠候补。每次清零只替换所选场次，保留其他活动。</p>
</details>
<details><summary>老师问时间和人数是怎么测的</summary>
<p>两站用同一套规则。正式站读取服务器时间，演示站用服务器时间加可调偏移量。提前 61 分钟还能排队，恰好提前 60 分钟就截止。回拨时间不会撤销清退，登录会话仍按真实时间计时。</p>
<p>原来 1 个名额报满，扩为 2 席会按正常规则递补。清零只清所选场次的报名、候补、签到、签到码和相关通知。报名人数是实际记录数，0/1 表示已有 0 人、总共 1 席。</p>
</details>
<details><summary>手机扫码解锁 · 请先关闭投屏</summary>
<p>此码能解锁换号和重置功能，仅供演示人员使用。手机与电脑共用这个演示站的数据，各自登录。</p>
<svg viewBox="0 0 49 49" shape-rendering="crispEdges" role="img" aria-label="手机专用演示入口"><path d="${path}" fill="#102e26"/></svg>
<button id="copy">复制解锁密钥</button>
</details>
<details><summary>给观众打开普通演示页面</summary>
<p><a href="${web}" target="_blank" rel="noreferrer">${web}</a><br>把以上网址发给观众即可。已解锁的浏览器请先锁定工具，或改用无痕窗口。</p>
</details>
<small>演示站预置 7 场练习活动和 10 场通知样例。重新演练无需重置全站。授权持续 12 小时，过期后重新打开本页。断网时双击同目录的「启动本机演示.cmd」。<br>本机演示、公网演示与正式站的数据相互独立。此页面含演示权限，请勿转发或投屏展示解锁二维码。</small>
<script>document.querySelector('#copy').onclick=async function(){const key=document.querySelector('#enter').hash.split('=')[1];try{await navigator.clipboard.writeText(key);this.textContent='已复制'}catch{prompt('请复制并妥善保管',key)}}</script>
</body></html>`,
);
console.log('已生成演示启动入口，仅保存在本机。');
