import BinaryBitmap from '@zxing/library/esm/core/BinaryBitmap';
import RGBLuminanceSource from '@zxing/library/esm/core/RGBLuminanceSource';
import HybridBinarizer from '@zxing/library/esm/core/common/HybridBinarizer';
import QRCodeReader from '@zxing/library/esm/core/qrcode/QRCodeReader';
import NotFoundException from '@zxing/library/esm/core/NotFoundException';
import ChecksumException from '@zxing/library/esm/core/ChecksumException';
import FormatException from '@zxing/library/esm/core/FormatException';

export function decodePixels(image: ImageData) {
  const { width, height, data } = image;
  const gray = new Uint8ClampedArray(width * height);
  for (let n = 0; n < gray.length; n++) {
    const p = n * 4;
    gray[n] = (data[p] + data[p + 1] * 2 + data[p + 2]) >> 2;
  }
  const frame = new RGBLuminanceSource(gray, width, height);
  try {
    const bitmap = new BinaryBitmap(new HybridBinarizer(frame));
    return new QRCodeReader().decode(bitmap).getText();
  } catch (error) {
    // 未对焦或画面中尚无完整票码，继续取下一帧。
    if (
      error instanceof NotFoundException ||
      error instanceof ChecksumException ||
      error instanceof FormatException
    )
      return null;
    throw error;
  }
}

export function readFrame(video: HTMLVideoElement, canvas: HTMLCanvasElement) {
  const { videoWidth: w, videoHeight: h } = video;
  if (!w || !h || video.readyState < 2) return null;
  const scale = Math.min(1, 900 / Math.max(w, h));
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('无法读取相机，请使用名单登记。');
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return decodePixels(ctx.getImageData(0, 0, canvas.width, canvas.height));
}
