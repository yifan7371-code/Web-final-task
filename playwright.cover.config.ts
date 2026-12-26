import { defineConfig } from '@playwright/test';
import account from './playwright.account.config';

export default defineConfig({
  ...account,
  testDir: './tests/cover',
  outputDir: '.local/evidence/a3-2/cover-results-' + Date.now(),
});
