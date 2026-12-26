import { coverEdge, originalLimit, jpegLimit } from '@/types/activityCover';
import { ApiError } from './httpApi';

function bad(): never {
  throw new ApiError(
    422,
    'INVALID_ORIGINAL',
    '原图损坏或不完整，请重新选择图片。',
  );
}

function size(width: number, height: number) {
  // 在创建位图前限制展开后的像素数，不能用压缩文件大小替代解码预算。
  if (!width || !height) bad();
  if (width > 8192 || height > 8192 || width * height > 16000000)
    throw new ApiError(
      413,
      'ORIGINAL_PIXELS',
      '原图最多 1600 万像素，单边不能超过 8192 像素。',
    );
  return { width, height };
}

function jpegSize(view: DataView) {
  const end = view.byteLength;
  if (view.getUint16(end - 2) !== 0xffd9) bad();
  let p = 2;
  while (p + 9 < end) {
    if (view.getUint8(p++) !== 255) bad();
    const marker = view.getUint8(p++);
    const length = view.getUint16(p);
    if (length < 2 || p + length > end) bad();
    if (marker === 0xc0 || marker === 0xc2)
      return size(view.getUint16(p + 5), view.getUint16(p + 3));
    if (marker === 0xda) bad();
    p += length;
  }
  return bad();
}

function pngSize(view: DataView) {
  if (view.getUint32(4) !== 0x0d0a1a0a || view.getUint32(12) !== 0x49484452)
    bad();
  const dimensions = size(view.getUint32(16), view.getUint32(20));
  for (let p = 8; p + 12 <= view.byteLength;) {
    const type = view.getUint32(p + 4);
    if (type === 0x6163544c) bad(); // 不加载多帧动画。
    p += 12 + view.getUint32(p);
    if (type === 0x49454e44 && p === view.byteLength) return dimensions;
  }
  return bad();
}

function webpFrame(view: DataView, p: number, type: number) {
  if (type === 0x5650384c) {
    const dimensions = view.getUint32(p + 1, true);
    return size(1 + (dimensions & 0x3fff), 1 + ((dimensions >>> 14) & 0x3fff));
  }
  if (type === 0x56503820)
    return size(
      view.getUint16(p + 6, true) & 0x3fff,
      view.getUint16(p + 8, true) & 0x3fff,
    );
  return bad();
}

function webpSize(view: DataView) {
  if (
    view.getUint32(8) !== 0x57454250 ||
    view.getUint32(4, true) + 8 !== view.byteLength
  )
    bad();
  let p = 12;
  if (view.getUint32(p) === 0x56503858) {
    if (view.getUint8(20) & 2) bad();
    size(
      1 + (view.getUint32(24, true) & 0xffffff),
      1 + (view.getUint32(26, true) >>> 8),
    );
    p = 30;
  }
  while (p + 8 < view.byteLength) {
    const type = view.getUint32(p);
    const n = view.getUint32(p + 4, true);
    if (p + 8 + n > view.byteLength) bad();
    if (type === 0x56503820 || type === 0x5650384c)
      return webpFrame(view, p + 8, type);
    p += 8 + n + (n % 2);
  }
  return bad();
}

function inspect(view: DataView) {
  if (view.byteLength < 24) bad();
  if (view.getUint16(0) === 0xffd8) return jpegSize(view);
  if (view.getUint32(0) === 0x89504e47) return pngSize(view);
  if (view.getUint32(0) === 0x52494646) return webpSize(view);
  throw new ApiError(415, 'ORIGINAL_TYPE', '请选择 JPG、PNG 或 WebP 图片。');
}

async function bitmap(file: File) {
  if (file.size > originalLimit)
    throw new ApiError(413, 'ORIGINAL_SIZE', '单张原图不能超过 8 MiB。');
  try {
    const dimensions = inspect(new DataView(await file.arrayBuffer()));
    // 浏览器按 EXIF 方向解码，90 度旋转会交换宽高；绘制后不再带原 EXIF。
    const image = await createImageBitmap(file, {
      imageOrientation: 'from-image',
    });
    if (image.width * image.height !== dimensions.width * dimensions.height) {
      image.close();
      bad();
    }
    return image;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    return bad();
  }
}

function render(image: ImageBitmap, scale: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) bad();
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function encode(canvas: HTMLCanvasElement) {
  for (const quality of [0.88, 0.76, 0.62]) {
    const result = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', quality),
    );
    if (
      result?.type === 'image/jpeg' &&
      result.size > 0 &&
      result.size <= jpegLimit
    )
      return result;
  }
  return null;
}

export async function compressCover(file: File): Promise<Blob> {
  const image = await bitmap(file);
  try {
    let scale = Math.min(1, coverEdge / Math.max(image.width, image.height));
    for (let step = 0; step < 4; step++) {
      const result = await encode(render(image, scale));
      if (result) return result;
      scale *= 0.75;
    }
    throw new ApiError(
      413,
      'COVER_COMPRESSION',
      '无法压缩为 120 KiB 以内的 JPEG，请换一张图片。',
    );
  } finally {
    image.close();
  }
}
