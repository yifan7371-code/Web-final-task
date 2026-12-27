import { defineConfig } from '@playwright/test';

// 这组脚本会注册临时用户、创建并取消测试活动，仅允许本地 D1。
export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  workers: 1,
  timeout: 45000,
  use: {
    baseURL: 'http://127.0.0.1:8798',
    viewport: { width: 1360, height: 800 },
    timezoneId: 'Asia/Shanghai',
    locale: 'zh-CN',
  },
  reporter: [['list']],
});
