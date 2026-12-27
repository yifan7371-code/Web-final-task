import { defineConfig } from '@playwright/test';

// 这组脚本会注册临时用户、创建并取消测试活动，仅允许本地 D1。
const database = '--persist-to .local/campus/db-' + Date.now();
const wrangler = 'node node_modules/wrangler/bin/wrangler.js';
export default defineConfig({
  webServer: {
    cwd: process.cwd(),
    command: [
      wrangler + ' d1 migrations apply DB --local ' + database,
      wrangler +
        ' d1 execute DB --local --file scripts/seed-preview.sql ' +
        database,
      wrangler + ' pages dev dist --ip 127.0.0.1 --port 8798 ' + database,
    ].join(' && '),
    url: 'http://127.0.0.1:8798/api/activities',
    env: {
      CI: 'true',
      WRANGLER_SEND_METRICS: 'false',
      WRANGLER_HIDE_BANNER: 'true',
    },
    reuseExistingServer: false,
    timeout: 90000,
  },
  testDir: '.',
  testMatch: '**/*.spec.ts',
  workers: 1,
  timeout: 45000,
  use: {
    channel: process.env.PLAYWRIGHT_CHANNEL,
    baseURL: 'http://127.0.0.1:8798',
    viewport: { width: 1360, height: 800 },
    timezoneId: 'Asia/Shanghai',
    locale: 'zh-CN',
  },
  reporter: [['list']],
});
