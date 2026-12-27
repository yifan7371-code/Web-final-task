import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from '@playwright/test';

function wslPath(flag, path) {
  return execFileSync('wslpath', [flag, path], { encoding: 'utf8' }).trim();
}

async function receive(page, name, start, dir) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    start(),
  ]);
  expect(download.suggestedFilename()).toBe(name);
  expect(await download.failure()).toBeNull();
  return readFile(dir ? join(dir, name) : await download.path(), 'utf8');
}

// WSL 的临时目录对 Windows Edge 不可见。只修改测试的独立上下文，
// 保持 CDP 会话到读完磁盘文件，提前断开会让浏览器恢复默认下载目录。
export async function downloadText(page, name, start) {
  if (!process.env.EDGE_CDP_URL || !process.env.WSL_DISTRO_NAME)
    return receive(page, name, start);
  const session = await page.context().newCDPSession(page);
  let dir;
  try {
    const { targetInfo } = await session.send('Target.getTargetInfo');
    const { browserContextId } = targetInfo;
    if (!browserContextId) throw new Error('下载测试需要独立的浏览器上下文。');
    const temp = execFileSync('cmd.exe', ['/d', '/c', 'echo %TEMP%'], {
      cwd: '/mnt/c',
      encoding: 'utf8',
    }).trim();
    dir = await mkdtemp(join(wslPath('-u', temp), 'campus-ics-'));
    await session.send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      browserContextId,
      downloadPath: wslPath('-w', dir),
      eventsEnabled: true,
    });
    return await receive(page, name, start, dir);
  } finally {
    await session.detach();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
}
