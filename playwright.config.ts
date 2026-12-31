import { defineConfig } from '@playwright/test';
import campus from './tests/campus/playwright.config';

// 默认验收和校园场景共用正式站构建、独立本地 D1 与临时账号。
export default defineConfig({
  ...campus,
  testDir: './tests/campus',
  retries: 0,
  reporter: [
    ['list'],
    [
      'json',
      {
        outputFile:
          process.env.E2E_REPORT_PATH ||
          '.local/evidence/manual/e2e-results.json',
      },
    ],
  ],
});
