import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = 'http://127.0.0.1:8937';
process.chdir(root);
async function running() {
  try {
    const res = await fetch(base + '/__demo_health', {
      signal: AbortSignal.timeout(1300),
      redirect: 'error',
    });
    const state = await res.json().catch(() => null);
    if (!res.ok || state?.site !== 'liyuan-local-demo')
      throw new Error('port is occupied');
    return !!state.ready;
  } catch (e) {
    if (e.cause?.code === 'ECONNREFUSED') return false;
    throw new Error('本机 8937 端口未返回演示站标识，请检查该端口后重试。');
  }
}
function windows(script) {
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "$ErrorActionPreference='Stop'; " + script,
    ],
    {
      cwd: root,
      windowsHide: true,
      env: { ...process.env, DEMO_NODE: process.execPath },
      stdio: 'inherit',
    },
  );
}
async function main() {
  const mode = process.argv[2];
  if (!['open', 'start', 'stop'].includes(mode))
    throw new Error('请指定 open、start 或 stop。');
  const started = await running();
  if (mode === 'stop') {
    if (!started) return;
    const key = await readFile('.local/demo-release/local.key', 'utf8');
    const out = await fetch(base + '/__demo_stop', {
      method: 'POST',
      headers: { 'X-Demo-Key': key },
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    });
    if (!out.ok || !(await out.json()).ok)
      throw new Error('未能关闭本机演示服务。');
    return;
  }
  if (!started) {
    windows(
      "Start-Process -WindowStyle Hidden -FilePath $env:DEMO_NODE -ArgumentList 'demo/local.mjs' -WorkingDirectory (Get-Location).Path",
    );
    for (let n = 0; n < 80; n++) {
      await delay(250);
      if (await running()) break;
    }
  }
  if (!(await running()))
    throw new Error(
      '演示站未能启动，请在项目中运行 node demo/local.mjs 查看原因。',
    );
  if (mode === 'open')
    windows(
      "Start-Process -FilePath (Resolve-Path -LiteralPath '.local/demo-release/local.html').Path",
    );
  console.log('本机演示已就绪', base);
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
