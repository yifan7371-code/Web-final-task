import { test as base, expect } from '@playwright/test';

// WSL 使用 Windows 侧已启动的专用 Edge，其他开发机仍可沿用 Playwright 默认配置。
const endpoint = process.env.EDGE_CDP_URL;
const useRemoteEdge = endpoint || process.env.WSL_DISTRO_NAME;

export const test = useRemoteEdge
  ? base.extend({
      browser: [
        async ({ playwright }, runWithBrowser) => {
          if (!endpoint)
            throw new Error('请先连接 Windows Edge 并指定 EDGE_CDP_URL。');
          const browser = await playwright.chromium.connectOverCDP(endpoint);
          try {
            await runWithBrowser(browser);
          } finally {
            await browser.close();
          }
        },
        { scope: 'worker' },
      ],
    })
  : base;
export { expect };
