import { resolve } from 'node:path';
import { build } from 'vite';
// 直接打包交接示例。测试不需要也不在站点增加调试入口。
export async function attach(page, id) {
  if (!(await page.evaluate(() => !!window.managementExample))) {
    const bundle = await build({
      configFile: false,
      publicDir: false,
      logLevel: 'silent',
      resolve: { alias: { '@': resolve('src') } },
      build: {
        write: false,
        lib: {
          entry: resolve('docs/liuyifan/A3-4.examples.ts'),
          formats: ['iife'],
          name: 'managementExample',
        },
      },
    });
    const content = [bundle]
      .flat()[0]
      .output.find((item) => item.type === 'chunk' && item.isEntry).code;
    await page.addScriptTag({ content });
  }
  await page.evaluate((id) => {
    window.management?.dispose();
    window.cleared = false;
    window.management = window.managementExample.openManagement(id, () => {
      window.cleared = true;
    });
  }, id);
}
export function device(page) {
  return (method, path, expected, data) =>
    page.evaluate(
      async ({ method, path, expected, data }) => {
        const result = await fetch('/api/' + path, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        });
        if (result.status !== expected)
          throw Error('接口 HTTP ' + result.status);
        return result.json();
      },
      { method, path, expected, data },
    );
}
