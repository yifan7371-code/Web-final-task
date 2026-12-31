import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'vite';
import { chromium } from '@playwright/test';
import jpeg from 'jpeg-js';
import { check } from './account-checks.mjs';

// 只在内存打包实际的 TypeScript 封装。没有测试路由或挂在生产页面上的调试入口。
export async function coverClient() {
  const output = await build({
    configFile: false,
    publicDir: false,
    logLevel: 'silent',
    resolve: { alias: { '@': resolve('src') } },
    build: {
      write: false,
      lib: {
        entry: resolve('src/services/activityCoverApi.ts'),
        formats: ['iife'],
        name: 'coverClient',
      },
    },
  });
  return [output]
    .flat()[0]
    .output.find((item) => item.type === 'chunk' && item.isEntry).code;
}

export async function photoFiles(files) {
  check(files.length === 2 && files.every(Boolean) && files[0] !== files[1]);
  const buffers = [];
  for (const path of files) {
    const info = await stat(path);
    check(info.isFile() && info.size > 0 && info.size <= 8 * 1024 * 1024);
    const data = await readFile(path);
    check(data.length === info.size && data.readUInt16BE(0) === 0xffd8);
    buffers.push({ name: 'sample.jpg', mimeType: 'image/jpeg', buffer: data });
  }
  check(!buffers[0].buffer.equals(buffers[1].buffer));
  return buffers;
}

export async function localPhotos(files) {
  const items = await photoFiles(files);
  return compressSamples(items, process.env.PLAYWRIGHT_CHANNEL ?? 'msedge');
}

export async function compressSamples(items, channel) {
  const client = await coverClient();
  const browser = await chromium.launch({ channel });
  try {
    // 两张文件均须在离线页面转换并完整解码通过，之后才允许发出测试站的第一个请求。
    const page = await browser.newPage({ offline: true });
    await page.setContent('<input type="file" multiple>');
    await page.addScriptTag({ content: client });
    await page.locator('input').setInputFiles(items);
    const data = await page.evaluate(async () => {
      const output = [];
      for (const file of document.querySelector('input').files) {
        const blob = await window.coverClient.compressCover(file);
        output.push(Array.from(new Uint8Array(await blob.arrayBuffer())));
      }
      return output;
    });
    const compressed = data.map((values) => Buffer.from(values));
    check(compressed.length === 2 && !compressed[0].equals(compressed[1]));
    for (const picture of compressed) {
      check(picture.length <= 120 * 1024);
      const image = jpeg.decode(picture, {
        useTArray: true,
        tolerantDecoding: false,
        maxMemoryUsageInMB: 32,
        maxResolutionInMP: 1,
      });
      check(image.width <= 960 && image.height <= 960);
      console.log(
        '本机转换 JPEG 字节/宽/高',
        picture.length,
        image.width,
        image.height,
      );
    }
    return compressed;
  } finally {
    await browser.close();
  }
}
