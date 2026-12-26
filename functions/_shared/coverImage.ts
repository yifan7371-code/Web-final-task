import { decode } from 'jpeg-js';
import {
  coverEdge,
  coverPixels,
  jpegLimit,
} from '../../src/types/activityCover';
import { AuthError } from './authHttp';

function damaged(): never {
  throw new AuthError(
    422,
    'INVALID_COVER',
    '封面不是完整有效的 JPEG，请重新压缩。',
  );
}
function unsupported(): never {
  throw new AuthError(415, 'COVER_TYPE', '请使用压缩后的标准 JPEG 封面。');
}
function large(): never {
  throw new AuthError(
    413,
    'COVER_TOO_LARGE',
    '封面不能超过 120 KiB，最长边不能超过 960 像素。',
  );
}

async function readBounded(request: Request) {
  if (Number(request.headers.get('Content-Length')) > jpegLimit) large();
  if (request.headers.get('Content-Type')?.toLowerCase() !== 'image/jpeg')
    unsupported();
  const reader = request.body?.getReader();
  if (!reader) damaged();
  // 分块请求也按实际字节上限读取，不能先把任意长度的正文放入内存。
  const buffer = new Uint8Array(jpegLimit);
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.length > jpegLimit) {
      await reader.cancel().catch(() => undefined);
      large();
    }
    buffer.set(value, size);
    size += value.length;
  }
  return buffer.slice(0, size);
}

const word = (bytes: Uint8Array, p: number) => bytes[p] * 256 + bytes[p + 1];

function checkSize(width: number, height: number) {
  if (!width || !height) damaged();
  if (width > coverEdge || height > coverEdge || width * height > coverPixels)
    large();
}

function frameInfo(data: Uint8Array) {
  const height = word(data, 1);
  const width = word(data, 3);
  const count = data[5];
  checkSize(width, height);
  if (data[0] !== 8 || ![1, 3].includes(count)) unsupported();
  if (data.length !== 6 + 3 * count) damaged();
  const ids = new Set<number>();
  for (let i = 6; i < data.length; i += 3) {
    if (ids.has(data[i]) || data[i + 2] > 3) damaged();
    ids.add(data[i]);
    if (![0x11, 0x12, 0x21, 0x22].includes(data[i + 1])) unsupported();
  }
  return { width, height, ids };
}

function checkTables(marker: number, data: Uint8Array) {
  if (!data.length || data.length > 1100) damaged();
  for (let at = 0; at < data.length;) {
    const table = data[at++];
    if (marker === 0xdb) {
      if (
        table > 3 ||
        at + 64 > data.length ||
        data.subarray(at, at + 64).includes(0)
      )
        damaged();
      at += 64;
    } else {
      if (![0, 1, 2, 3, 16, 17, 18, 19].includes(table)) damaged();
      at = checkHuffman(data, at, table < 16);
    }
  }
}

// 在调用解码器前限定表长度和码树空间，防止损坏的表把后续区段当成符号。
function checkHuffman(data: Uint8Array, at: number, dc: boolean) {
  if (at + 16 > data.length) damaged();
  let free = 1;
  let count = 0;
  for (const n of data.subarray(at, at + 16)) {
    free = free * 2 - n;
    if (free <= 0) damaged();
    count += n;
  }
  at += 16;
  if (!count || count > 256 || at + count > data.length) damaged();
  for (const code of data.subarray(at, at + count)) {
    if (dc ? code > 11 : (code & 15) > 10) damaged();
  }
  return at + count;
}

function scanInfo(scan: Uint8Array, ids: Set<number>) {
  if (scan[0] !== ids.size || scan.length !== 4 + ids.size * 2) damaged();
  for (let i = 1; i < scan.length - 3; i += 2) {
    if (!ids.delete(scan[i]) || (scan[i + 1] & 0xcc) !== 0) damaged();
  }
  if (scan.at(-3) !== 0 || scan.at(-2) !== 63 || scan.at(-1) !== 0) damaged();
}

function checkEnd(bytes: Uint8Array, at: number) {
  // 只接收浏览器输出的单扫描基线 JPEG；拒绝截断、拼接、尾随数据和嵌套帧。
  if (at >= bytes.length - 2 || word(bytes, bytes.length - 2) !== 0xffd9)
    damaged();
  for (let p = at; p < bytes.length - 2; p++) {
    if (bytes[p] === 255 && bytes[++p] !== 0) damaged();
  }
}

function colorProfile(data: Uint8Array) {
  // Edge 的 Canvas 会附加标准 ICC 色彩配置。只允许小型单段配置，核对序号、长度与签名。
  if (data.length < 142 || data.length > 8192) damaged();
  const text = new TextDecoder();
  if (
    text.decode(data.subarray(0, 12)) !== 'ICC_PROFILE\0' ||
    word(data, 12) !== 0x0101 ||
    word(data, 14) !== 0 ||
    word(data, 16) !== data.length - 14 ||
    text.decode(data.subarray(50, 54)) !== 'acsp'
  )
    damaged();
}

function header(marker: number, data: Uint8Array) {
  if (marker === 0xe2) return colorProfile(data);
  if (marker === 0xdb || marker === 0xc4) return checkTables(marker, data);
  // 不保留 EXIF、文件注释或缩略图。无内容的填充段不携带原图元数据。
  if (marker === 0xe0 && data.length === 14 && data[12] === 0 && data[13] === 0)
    return;
  if (marker === 0xfe && data.every((n) => n === 0 || n === 32)) return;
  unsupported();
}

function segment(bytes: Uint8Array, at: number) {
  const end = at + 2 + word(bytes, at + 2);
  if (!(end >= at + 4 && end <= bytes.length)) damaged();
  return { marker: bytes[at + 1], data: bytes.subarray(at + 4, end), end };
}

function inspect(bytes: Uint8Array) {
  if (word(bytes, 0) !== 0xffd8) unsupported();
  let frame;
  let at = 2;
  let parts = 0;
  while (at < bytes.length) {
    if (bytes[at] !== 255 || ++parts > 48) damaged();
    const { marker, data, end } = segment(bytes, at);
    if (marker === 0xda) {
      if (!frame) damaged();
      scanInfo(data, frame.ids);
      checkEnd(bytes, end);
      return frame;
    }
    if (marker === 0xc0) {
      if (frame) damaged();
      frame = frameInfo(data);
    } else header(marker, data);
    at = end;
  }
  return damaged();
}

export async function readCover(request: Request) {
  const bytes = await readBounded(request);
  const frame = inspect(bytes);
  try {
    // 头部验证只用于提前限额。必须完整解码像素，禁用容错并另设解码器内存上限。
    const image = decode(bytes, {
      useTArray: true,
      tolerantDecoding: false,
      maxMemoryUsageInMB: 32,
      maxResolutionInMP: 1,
    });
    if (
      image.width !== frame.width ||
      image.height !== frame.height ||
      image.data.length !== image.width * image.height * 4
    )
      damaged();
  } catch {
    damaged();
  }
  return bytes.buffer;
}
