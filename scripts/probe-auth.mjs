import { Miniflare } from 'miniflare';

// 仅在本地 workerd 运行。永远不输出输入、盐或派生数据。
const worker = new Miniflare({
  workers: [
    {
      config: {
        name: 'local-auth',
        compatibilityDate: '2026-12-01',
        compatibilityFlags: ['nodejs_compat'],
        manifest: {
          mainModule: 'probe.mjs',
          modules: {
            'probe.mjs': {
              type: 'esm',
              contents: `
    import * as kdf from 'node:crypto';
    export default {
      async fetch(request) {
        const input = crypto.getRandomValues(new Uint8Array(24));
        const salt = crypto.getRandomValues(new Uint8Array(16));
        try {
          switch (new URL(request.url).pathname) {
            case '/argon2':
              return new Response(typeof kdf.argon2 === 'function' ? 'present' : 'absent');
            case '/pbkdf2':
              kdf.pbkdf2Sync(input, salt, 600000, 32, 'sha256');
              break;
            case '/webcrypto': {
              const key = await crypto.subtle.importKey('raw', input, 'PBKDF2', false, ['deriveBits']);
              await crypto.subtle.deriveBits({name:'PBKDF2', hash:'SHA-256', salt, iterations:600000}, key, 256);
              break;
            }
            case '/scrypt':
              kdf.scryptSync(input, salt, 32, { N: 16384, r: 8, p: 5, maxmem: 32 * 1024 * 1024 });
              break;
            default: return new Response('ready');
          }
          return new Response('ok');
        } catch (e) {
          const reason = /100,?000/.test(e.message) ? 'iteration limit 100000' : e.name;
          return new Response('unsupported: ' + reason);
        }
      }
    }
  `,
            },
          },
        },
      },
    },
  ],
});
try {
  for (const path of [
    'warmup',
    'argon2',
    'pbkdf2',
    'webcrypto',
    'scrypt',
    'scrypt',
    'scrypt',
  ]) {
    const start = performance.now();
    const response = await worker.dispatchFetch('http://localhost/' + path);
    const result = await response.text();
    console.log(
      path,
      result,
      'local elapsed ms',
      Math.round(performance.now() - start),
    );
    if (path === 'webcrypto' && result !== 'ok') process.exitCode = 1;
  }
} finally {
  await worker.dispose();
}
