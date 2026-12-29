import { build as frontend } from 'vite';
import { build as bundle } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const home = dirname(fileURLToPath(import.meta.url));
const root = resolve(home, '..');
const output = join(root, '.local', 'demo-release', 'site');
await mkdir(output, { recursive: true });
process.chdir(root);

// 只有这个构建入口包含控制台。普通 shared 和 pages 构建继续走仓库原有入口。
await frontend({
  root,
  mode: 'shared',
  logLevel: 'warn',
  build: { outDir: output, emptyOutDir: true },
  plugins: [
    {
      name: 'rehearsal-shell',
      enforce: 'pre',
      transformIndexHtml: {
        order: 'pre',
        handler(html) {
          if (!html.includes('/src/main.tsx'))
            throw new Error('接入点变化，请核对首页入口。');
          return html
            .replace('/src/main.tsx', '/demo/entry.ts')
            .replace(
              '<title>校园活动管理平台</title>',
              '<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>荔园活动站 · 独立演示</title>',
            );
        },
      },
      transform(code, id) {
        if (!id.endsWith('/src/context/AccountContext.tsx')) return;
        const point = 'return (\n    <Context.Provider';
        const normalized = code.replaceAll('\r\n', '\n');
        if (!normalized.includes(point))
          throw new Error('账号提供器入口有变更。');
        return normalized.replace(
          point,
          "useEffect(()=>{ if(state.status==='ready')window.dispatchEvent(new CustomEvent('demo:viewer',{detail:state.account?.id??null})); },[state]);\n  " +
            point,
        );
      },
    },
  ],
});

const matchClock =
  /[\\/]functions[\\/]_shared[\\/](activityCover|activityCreation|checkinHttp|commentsHttp|enrollmentHttp|enrollmentStore|meHttp|organizerHttp)\.ts$/;
const adjusted = new Set();
await bundle({
  entryPoints: [join(home, 'worker.ts')],
  outfile: join(output, '_worker.js'),
  bundle: true,
  minify: true,
  platform: 'neutral',
  format: 'esm',
  target: 'es2022',
  external: ['node:*'],
  plugins: [
    {
      name: 'rehearsal-clock',
      setup(builder) {
        builder.onLoad({ filter: matchClock }, async ({ path }) => {
          const s = await readFile(path, 'utf8');
          if (!s.includes('Date.now'))
            throw new Error('请核对计时入口 ' + path);
          adjusted.add(path);
          return {
            loader: 'ts',
            contents:
              "import {demoNow as rehearsalClock} from '../../demo/clock';\n" +
              s.replace(/\bDate\.now\b/g, 'rehearsalClock'),
          };
        });
      },
    },
  ],
});
if (adjusted.size !== 8)
  throw new Error('演示计时模块数量不匹配：' + adjusted.size);
await writeFile(
  join(output, '_routes.json'),
  JSON.stringify({ version: 1, include: ['/api/*'], exclude: [] }),
);
await writeFile(
  join(output, '_headers'),
  '/*\n  X-Robots-Tag: noindex, nofollow\n  Referrer-Policy: no-referrer\n  X-Frame-Options: DENY\n',
);
console.log('独立演示构建完成', output);
