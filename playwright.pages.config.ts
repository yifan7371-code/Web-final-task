import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4184/campus-activity-demo/';
export default defineConfig({
  testDir: './tests/platform',
  testMatch: '**/pages.spec.ts',
  workers: 1,
  retries: 0,
  reporter: [
    ['list'],
    ['json', { outputFile: '.local/evidence/nickname/pages-results.json' }],
  ],
  use: { baseURL, channel: process.env.PLAYWRIGHT_CHANNEL },
  webServer: {
    command:
      'node node_modules/vite/bin/vite.js preview --mode pages --host 127.0.0.1 --port 4184 --strictPort',
    url: baseURL,
    reuseExistingServer: false,
  },
});
