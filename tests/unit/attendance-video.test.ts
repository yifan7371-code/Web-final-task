import { expect, test } from 'vitest';
import QRCodeWriter from '@zxing/library/esm/core/qrcode/QRCodeWriter';
import BarcodeFormat from '@zxing/library/esm/core/BarcodeFormat';
import { decodePixels } from '@/pages/hosting/decode';
import { ticketValue } from '@/pages/hosting/attendance';

function frame(text?: string) {
  const data = new Uint8ClampedArray(512 * 512 * 4).fill(255);
  const image = {
    data,
    width: 512,
    height: 512,
    colorSpace: 'srgb',
  } as ImageData;
  if (!text) return image;
  const qr = new QRCodeWriter().encode(
    text,
    BarcodeFormat.QR_CODE,
    242,
    242,
    new Map(),
  );
  // 分享海报上的 242 像素码放大两倍，居中出现在测试视频里。
  for (let y = 0; y < 484; y++) {
    for (let x = 0; x < 484; x++) {
      if (qr.get(x >> 1, y >> 1))
        data.set([8, 46, 44, 255], ((y + 14) * 512 + x + 14) * 4);
    }
  }
  return image;
}

test('正对海报时即使常规定位失败，也能读出原链接并拒绝当作签到凭证', () => {
  const url =
    'http://127.0.0.1:8798/activities/d1ed46b5-afe8-4b07-adcc-d00c63f0d256';
  const value = decodePixels(frame(url));
  expect(value).toBe(url);
  expect(() => ticketValue(value!)).toThrow(/活动链接/);
});

test('无二维码的画面继续取景，普通个人码仍正常解码', () => {
  expect(decodePixels(frame())).toBeNull();
  expect(decodePixels(frame('test-ticket-x'))).toBe('test-ticket-x');
});
