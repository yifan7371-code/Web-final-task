import { defineConfig } from '@playwright/test';
import account from './playwright.account.config';

// 单独迁移临时库，避免增量发布影响 A1 两场种子的断言。
export default defineConfig({
  ...account,
  testDir: './tests/creation',
  outputDir: '.local/evidence/nickname/creation-results',
});
