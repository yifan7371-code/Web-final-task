import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:8791';
const evidence = '.local/evidence/nickname';
const dbDir = '.local/d1-tests/' + Date.now();
const state = '--persist-to ' + dbDir;
const wrangler = 'node node_modules/wrangler/bin/wrangler.js';

export default defineConfig({
  metadata: { dbDir },
  testDir: './tests/platform',
  testMatch: ['**/api.spec.ts', '**/shared.spec.ts'],
  workers: 1,
  retries: 0,
  reporter: [
    ['list'],
    ['json', { outputFile: evidence + '/shared-results.json' }],
  ],
  outputDir: evidence + '/shared-artifacts',
  use: {
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    locale: 'zh-CN',
    screenshot: 'off',
    trace: 'off',
  },
  webServer: {
    command: [
      `${wrangler} d1 migrations apply DB --local ${state}`,
      `${wrangler} d1 execute DB --local --file scripts/seed-preview.sql ${state}`,
      `${wrangler} pages dev dist --ip 127.0.0.1 --port 8791 ${state}`,
    ].join(' && '),
    url: baseURL,
    env: {
      CI: 'true',
      WRANGLER_SEND_METRICS: 'false',
      WRANGLER_HIDE_BANNER: 'true',
    },
    reuseExistingServer: false,
    timeout: 90000,
  },
});
