import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import ts from 'typescript';

// 从工程读取兼容配置，并在本地 workerd 里运行正式认证模块，避免探针另写一套算法。
const config = ts.parseConfigFileTextToJson(
  'wrangler.jsonc',
  readFileSync('wrangler.jsonc', 'utf8'),
).config;
const password = ts.transpileModule(
  readFileSync('functions/_shared/password.ts', 'utf8'),
  {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  },
).outputText;

const probe = `
import { matchesPassword, passwordRecord, randomHex } from './password.mjs';

export default {
  async fetch(request) {
    const input = ' ' + randomHex(20) + ' ';
    const path = new URL(request.url).pathname;
    try {
      if (path === '/warmup') return new Response('ready');
      if (path === '/v1-verify') {
        // 仅构造内存中的旧格式样本，探测旧记录仍能否按原强度验证。
        const salt = randomHex(16);
        const utf8 = new TextEncoder();
        const key = await crypto.subtle.importKey('raw', utf8.encode(input), 'PBKDF2', false, ['deriveBits']);
        const bits = await crypto.subtle.deriveBits({name:'PBKDF2', hash:'SHA-256', salt:utf8.encode(salt), iterations:600000}, key, 256);
        const value = Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2,'0')).join('');
        const record = ['v1', 'pbkdf2-sha256', '600000', salt, value].join(':');
        return new Response(await matchesPassword(input, record) ? 'ok' : 'failed');
      }
      const record = await passwordRecord(input);
      if (!record.startsWith('v2:scrypt:16384:8:5:33554432:')) return new Response('failed');
      if (path === '/v2-check' && !(await matchesPassword(input, record))) return new Response('failed');
      return new Response('ok');
    } catch {
      return new Response('failed');
    }
  }
};`;

const worker = new Miniflare({
  workers: [
    {
      config: {
        name: 'local-auth',
        compatibilityDate: config.compatibility_date,
        compatibilityFlags: config.compatibility_flags,
        manifest: {
          mainModule: 'probe.mjs',
          modules: {
            'probe.mjs': { type: 'esm', contents: probe },
            'password.mjs': { type: 'esm', contents: password },
          },
        },
      },
    },
  ],
});

try {
  console.log(
    'local workerd',
    config.compatibility_date,
    'nodejs_compat',
    config.compatibility_flags.includes('nodejs_compat'),
  );
  for (const path of [
    'warmup',
    'v1-verify',
    'v2-single',
    'v2-repeat',
    'v2-repeat',
    'v2-repeat',
    'v2-check',
  ]) {
    const start = performance.now();
    const response = await worker.dispatchFetch('http://localhost/' + path);
    const pass =
      (await response.text()) === (path === 'warmup' ? 'ready' : 'ok');
    console.log(
      path,
      pass ? 'ok' : 'failed',
      'local elapsed ms',
      Math.round(performance.now() - start),
    );
    // 任何一次失败均保留非零退出状态，旧算法成功不能掩盖新版失败。
    if (!pass) process.exitCode = 1;
  }
} catch {
  console.error('本地运行时探测中止，请核对构建与兼容配置。');
  process.exitCode = 1;
} finally {
  await worker.dispose();
}
