import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { createSeedSnapshot } from './src/services/seed';

// Pages 不能改写未知路径。常用的无哈希书签也提供静态入口，
// 新发布的活动直接使用 HashRouter 链接，不必为每一个新 ID 重建站点。
function pagesEntries(): Plugin {
  return {
    name: 'campus-pages-entries',
    apply: 'build',
    generateBundle() {
      const routes = [
        'schedule',
        'organizer',
        'organizer/new',
        'activities/1',
        ...createSeedSnapshot(0).activities.flatMap(({ id }) => [
          'activities/' + id,
          'organizer/' + id + '/edit',
        ]),
      ];
      for (const route of routes) {
        const target = '../'.repeat(route.split('/').length) + '#/' + route;
        this.emitFile({
          type: 'asset',
          fileName: route + '/index.html',
          source: [
            '<!doctype html><html lang="zh-CN"><meta charset="utf-8">',
            '<meta name="viewport" content="width=device-width,initial-scale=1">',
            '<title>校园活动管理平台</title>',
            '<meta http-equiv="refresh" content="0;url=' + target + '">',
            '<a href="' + target + '">进入校园活动管理平台</a></html>',
          ].join(''),
        });
      }
      this.emitFile({ type: 'asset', fileName: '.nojekyll', source: '' });
    },
  };
}

function apiMode(mode: string) {
  if (mode === 'pages') return 'mock';
  if (mode === 'shared') return 'http';
  const value = loadEnv(mode, process.cwd(), 'VITE_').VITE_API_MODE;
  if (!value) return mode === 'production' ? 'http' : 'mock';
  if (value !== 'http' && value !== 'mock')
    throw new Error('VITE_API_MODE 仅支持 mock 和 http');
  return value;
}

export default defineConfig(({ mode }) => ({
  define: { 'import.meta.env.VITE_API_MODE': JSON.stringify(apiMode(mode)) },
  base: mode === 'pages' ? '/campus-activity-demo/' : '/',
  plugins: [react(), mode === 'pages' && pagesEntries()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    include: ['tests/unit/**/*.test.{ts,tsx,mjs}'],
    environment: 'node',
  },
}));
