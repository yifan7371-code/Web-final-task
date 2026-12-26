import { defineConfig } from '@playwright/test';
import shared from './playwright.shared.config';

export default defineConfig({
  ...shared,
  testDir: './tests/account',
  testMatch: '**/*.spec.mjs',
  outputDir: '.local/evidence/nickname/account-results',
  reporter: [['list']],
  timeout: 90000,
  use: {
    ...shared.use,
    trace: 'off',
    video: 'off',
    screenshot: 'off',
  },
});
