import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';

const root = fileURLToPath(new URL('../', import.meta.url));
const release = join(root, '.local', 'demo-release');
const site = join(release, 'site');
const host = '127.0.0.1';
const port = process.argv[2] === '--test-port=8938' ? 8938 : 8937;
const authority = host + ':' + port;
const origin = 'http://' + authority;

function runtime() {
  // 独立的临时 D1，每次启动重建。不读取 Wrangler 绑定，不向外部发送请求。
  return new Miniflare({
    host,
    port: 0,
    cf: false,
    enableDevRegistry: false,
    telemetry: { enabled: false },
    workers: [
      {
        config: {
          name: 'demo-local',
          compatibilityDate: '2026-12-01',
          compatibilityFlags: ['nodejs_compat'],
          env: { DEMO_DB: { type: 'd1', id: 'demo-local-dev' } },
          manifest: {
            mainModule: 'main.mjs',
            modules: {
              'main.mjs': {
                type: 'esm',
                contents: readFileSync(join(site, '_worker.js'), 'utf8'),
              },
            },
          },
        },
        dev: {
          outboundService: {
            type: 'fetcher',
            handler: () => new Response(null, { status: 403 }),
          },
        },
      },
    ],
  });
}

async function initialize(mf, key) {
  const db = await mf.getD1Database('DEMO_DB');
  const dir = join(root, 'migrations');
  const files = readdirSync(dir)
    .filter((f) => /^000[1-8]_.*\.sql$/.test(f))
    .sort();
  if (
    files.length !== 8 ||
    files.some((f, i) => !f.startsWith('000' + (i + 1) + '_'))
  )
    throw new Error();
  for (const file of [
    ...files.map((f) => join(dir, f)),
    join(release, 'local.sql'),
  ]) {
    // 只在下一条顶层语句前分隔，保留触发器内部的分号。
    const sql = readFileSync(file, 'utf8')
      .replaceAll('\r', '')
      .replace(/^--.*$/gm, '')
      .trim();
    await db.batch(
      sql
        .split(/;\s*\n(?=(?:ALTER|CREATE|INSERT|DROP) )/)
        .map((q) => db.prepare(q)),
    );
  }
  // 通过演示站自身的接口初始化，随后撤销这次内部授权。
  const post = async (body, cookie = '') => {
    const response = await mf.dispatchFetch(origin + '/api/demo', {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        Cookie: cookie,
      },
      body: JSON.stringify(body),
      redirect: 'manual',
    });
    if (!response.ok || !(await response.json()).ok) throw new Error();
    return response.headers;
  };
  const headers = await post({ action: 'unlock', key });
  const cookie = headers
    .getSetCookie()
    .find((c) => c.startsWith('local_demo_tools='))
    ?.split(';')[0];
  if (!cookie) throw new Error();
  await post({ action: 'reset' }, cookie);
  await post({ action: 'lock' }, cookie);
}

const mime = {
  js: 'application/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  woff2: 'font/woff2',
};
function publicFiles() {
  const assets = new Map();
  for (const folder of ['assets', 'covers']) {
    for (const entry of readdirSync(join(site, folder), {
      withFileTypes: true,
    })) {
      const type = mime[entry.name.split('.').at(-1)];
      if (
        !entry.isFile() ||
        typeof type !== 'string' ||
        !/^[\w-]+\.[\w]+$/.test(entry.name)
      )
        continue;
      assets.set('/' + folder + '/' + entry.name, {
        type,
        bytes: readFileSync(join(site, folder, entry.name)),
      });
    }
  }
  const index = {
    type: 'text/html; charset=utf-8',
    bytes: readFileSync(join(site, 'index.html')),
  };
  return (path) => {
    if (assets.has(path)) return assets.get(path);
    if (path === '/index.html') return index;
    if (/^\/(?:assets|covers|api)(?:\/|$)/.test(path)) return;
    if (path.split('/').every((p) => !p || /^[a-zA-Z0-9][\w-]*$/.test(p)))
      return index;
  };
}

async function api(mf, req, res, url) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 1024 * 1024) return res.writeHead(413).end();
    chunks.push(c);
  }
  const headers = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (
      ['cookie', 'origin', 'accept', 'content-type', 'sec-fetch-site'].includes(
        name,
      ) ||
      (name.startsWith('x-') && name !== 'x-demo-key')
    )
      headers[name] = value;
  }
  const reply = await mf.dispatchFetch(url.href, {
    method: req.method,
    headers,
    redirect: 'manual',
    ...(size ? { body: Buffer.concat(chunks) } : {}),
  });
  const bytes = Buffer.from(await reply.arrayBuffer());
  res.statusCode = reply.status;
  for (const [k, v] of reply.headers) {
    if (
      ![
        'connection',
        'content-encoding',
        'content-length',
        'transfer-encoding',
        'set-cookie',
      ].includes(k)
    )
      res.setHeader(k, v);
  }
  const cookies = reply.headers.getSetCookie();
  if (cookies.length) res.setHeader('Set-Cookie', cookies);
  res.end(bytes);
}

function json(res, data) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}
function serve(mf, key, lookup) {
  const server = createServer(async (req, res) => {
    try {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
      );
      if (
        req.socket.remoteAddress !== host ||
        req.headers.host !== authority ||
        !req.url.startsWith('/') ||
        req.url.startsWith('//') ||
        req.url.includes('\\')
      )
        return res.writeHead(403).end();
      const url = new URL(req.url, origin);
      if (url.origin !== origin) return res.writeHead(403).end();
      const path = url.pathname;
      if (path === '/__demo_health' && req.method === 'GET')
        return json(res, { ok: true, site: 'liyuan-local-demo', ready: true });
      if (path === '/__demo_stop' && req.method === 'POST') {
        if (req.headers.origin !== origin && req.headers['x-demo-key'] !== key)
          return res.writeHead(403).end();
        res.once('finish', stop);
        res.setHeader('Connection', 'close');
        return json(res, { ok: true });
      }
      if (path.startsWith('/api/')) return await api(mf, req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD')
        return res.writeHead(405).end();
      const asset = lookup(path);
      if (!asset) return res.writeHead(404).end();
      res.setHeader('Content-Type', asset.type);
      res.end(asset.bytes);
    } catch {
      res.writeHead(500).end();
    }
  });
  function stop() {
    if (!server.listening) return;
    server.close(() => void mf.dispose());
    server.closeAllConnections();
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
}

let mf;
let stage = '读取本机演示文件';
try {
  const key = readFileSync(join(release, 'local.key'), 'utf8');
  if (!/^[A-Za-z0-9_-]{32}$/.test(key)) throw new Error();
  const lookup = publicFiles();
  stage = '载入本机演示服务';
  mf = runtime();
  stage = '初始化临时数据库';
  await initialize(mf, key);
  stage = '监听本机端口 ' + port;
  await serve(mf, key, lookup);
  console.log('本机演示已就绪', origin);
} catch (error) {
  console.error(
    stage + '失败。',
    error.code === 'EADDRINUSE'
      ? '请检查端口是否已占用。'
      : '请检查本地构建、依赖和演示配置。',
  );
  await mf?.dispose();
  process.exitCode = 1;
}
