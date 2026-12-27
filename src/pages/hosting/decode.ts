import BinaryBitmap from '@zxing/library/esm/core/BinaryBitmap';
import RGBLuminanceSource from '@zxing/library/esm/core/RGBLuminanceSource';
import HybridBinarizer from '@zxing/library/esm/core/common/HybridBinarizer';
import DecodeHintType from '@zxing/library/esm/core/DecodeHintType';
import QRCodeReader from '@zxing/library/esm/core/qrcode/QRCodeReader';
import NotFoundException from '@zxing/library/esm/core/NotFoundException';
import ChecksumException from '@zxing/library/esm/core/ChecksumException';
import FormatException from '@zxing/library/esm/core/FormatException';

const isolatedCode = new Map([[DecodeHintType.PURE_BARCODE, true]]);

export function decodePixels(image: ImageData) {
  const { width, height, data } = image;
  const gray = new Uint8ClampedArray(width * height);
  for (let n = 0; n < gray.length; n++) {
    const p = n * 4;
    gray[n] = (data[p] + data[p + 1] * 2 + data[p + 2]) >> 2;
  }
  const frame = new RGBLuminanceSource(gray, width, height);
  const bitmap = new BinaryBitmap(new HybridBinarizer(frame));
  const reader = new QRCodeReader();
  // 先定位真实取景中的二维码。正面、留白完整的码有时会定位失败，
  // 再从同一帧的黑白边界直接采样，后续仍须通过票码和服务端校验。
  for (const hints of [undefined, isolatedCode]) {
    try {
      return reader.decode(bitmap, hints).getText();
    } catch (error) {
      if (
        !(error instanceof NotFoundException) &&
        !(error instanceof ChecksumException) &&
        !(error instanceof FormatException)
      )
        throw error;
    }
  }
  return null;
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
