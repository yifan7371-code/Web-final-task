import { readFile } from 'node:fs/promises';
import { check } from '../../scripts/account-checks.mjs';
import { photoFiles, compressSamples } from '../../scripts/cover-photos.mjs';

// 仅本地测试使用仓库已有的两张分类照片。显式指定时仍严格检查两份 JPEG。
export async function samples() {
  const files = [process.env.COVER_SPORT, process.env.COVER_SKY];
  if (files.some((file) => file !== undefined)) return photoFiles(files);
  const items = [];
  for (const name of ['sports.webp', 'lecture.webp']) {
    const url = new URL('../../src/assets/campus/' + name, import.meta.url);
    const buffer = await readFile(url);
    check(buffer.length > 12 && buffer.length <= 8 * 1024 * 1024);
    check(buffer.toString('ascii', 0, 4) === 'RIFF');
    check(buffer.toString('ascii', 8, 12) === 'WEBP');
    items.push({ name, mimeType: 'image/webp', buffer });
  }
  check(!items[0].buffer.equals(items[1].buffer));
  return items;
}

export async function compressedSamples() {
  return compressSamples(await samples(), process.env.PLAYWRIGHT_CHANNEL);
}
