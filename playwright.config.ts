import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 20_000,
  reporter: [
    ['list'],
    ['html', { open: 'never' }],
    [
      'json',
      {
        outputFile:
          process.env.E2E_REPORT_PATH ||
          'docs/xunan/evidence/round-2/e2e-results.json',
      },
    ],
  ],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    channel: process.env.PLAYWRIGHT_CHANNEL,
    headless: true,
    viewport: { width: 1440, height: 1100 },
    timezoneId: 'Asia/Shanghai',
    locale: 'zh-CN',
    trace: 'on',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command:
      'node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
  },
});
