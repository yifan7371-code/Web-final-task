import { defineConfig } from '@playwright/test';
import account from './playwright.account.config';

export default defineConfig({
  ...account,
  testDir: './tests/cover',
  outputDir: '.local/evidence/a3-4/cover-results-' + Date.now(),
});
