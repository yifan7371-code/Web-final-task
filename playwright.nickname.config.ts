import { defineConfig } from '@playwright/test';
import account from './playwright.account.config';

// 独立启动一份临时 D1，沿用账号套件的超时、禁重试和私密信息保护。
export default defineConfig({
  ...account,
  testDir: './tests/nickname',
  outputDir: '.local/evidence/nickname-r1/nickname-results-' + Date.now(),
});
