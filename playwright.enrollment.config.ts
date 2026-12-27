import { defineConfig } from '@playwright/test';
import account from './playwright.account.config';
export default defineConfig({
  ...account,
  testDir: './tests/enrollment',
  outputDir: '.local/evidence/a3-4-r1/enrollment-results-' + Date.now(),
});
