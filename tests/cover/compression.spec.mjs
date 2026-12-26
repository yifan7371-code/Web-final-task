import { test } from '@playwright/test';
import { check, local } from '../../scripts/account-checks.mjs';
import { coverClient } from '../../scripts/cover-photos.mjs';
import { organizer, upload } from '../../scripts/cover-checks.mjs';

test('实际 Canvas 压缩 8 MiB 边界、PNG 和 WebP 透明、EXIF 方向、坏图及像素上限', async ({
  page,
}) => {
  await page.goto(local + '/');
  await page.addScriptTag({ content: await coverClient() });
  const result = await page.evaluate(async () => {
    const { compressCover } = window.coverClient;
    const canvas = document.createElement('canvas');
    canvas.width = 80;
    canvas.height = 40;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#f00';
    ctx.fillRect(0, 0, 40, 40);
    const make = (type) =>
      new Promise((resolve) => canvas.toBlob(resolve, type));
    const jpg = new Uint8Array(await (await make('image/jpeg')).arrayBuffer());
    const png = await make('image/png');
    const webp = await make('image/webp');
    async function output(blob) {
      const file = new File([blob], 'input', { type: blob.type });
      const image = await compressCover(file);
      if (image.type !== 'image/jpeg' || image.size > 122880)
        throw new Error('输出格式或体积');
      const view = await createImageBitmap(image);
      const preview = document.createElement('canvas');
      const g = preview.getContext('2d');
      g.drawImage(view, 0, 0);
      const white = g
        .getImageData(68, 20, 1, 1)
        .data.slice(0, 3)
        .every((v) => v > 240);
      const shape = [view.width, view.height, white];
      view.close();
      return {
        shape,
        bytes: Array.from(new Uint8Array(await image.arrayBuffer())),
      };
    }
    // 在 SOI 后插入长度合法的空 COM 区段，边界两侧均独立解码，避免用坏图代替大小测试。
    function pad(size) {
      const parts = [jpg.slice(0, 2)];
      for (let left = size - jpg.length; left > 0;) {
        const n = Math.min(60000, left);
        const data = new Uint8Array(n);
        data.set([255, 254, (n - 2) >> 8, (n - 2) & 255]);
        parts.push(data);
        left -= n;
      }
      return new Blob([...parts, jpg.slice(2)], { type: 'image/jpeg' });
    }
    const exact = pad(8 * 1024 * 1024);
    const over = pad(exact.size + 1);
    for (const blob of [exact, over]) {
      const decoded = await createImageBitmap(blob);
      if (decoded.width !== 80) throw new Error('边界样本不可解码');
      decoded.close();
    }
    const exif = Uint8Array.from([
      255, 225, 0, 34, 69, 120, 105, 102, 0, 0, 73, 73, 42, 0, 8, 0, 0, 0, 1, 0,
      18, 1, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0,
    ]);
    const oriented = new Blob([jpg.slice(0, 2), exif, jpg.slice(2)], {
      type: 'image/jpeg',
    });
    const inputs = [exact, png, webp, oriented];
    const outputs = [];
    for (const item of inputs) outputs.push(await output(item));
    const wide = jpg.slice();
    const index = wide.findIndex((n, i) => n === 255 && wide[i + 1] === 192);
    if (index < 0) throw new Error('无基线帧');
    wide.set([255, 255], index + 7);
    const failures = [];
    for (const body of [
      over,
      new Blob([wide]),
      new Blob([new Uint8Array(40)]),
      new Blob([jpg.slice(0, -2)]),
    ]) {
      try {
        await compressCover(
          new File([body], 'fake.jpg', { type: 'image/jpeg' }),
        );
        failures.push('accepted');
      } catch (error) {
        failures.push(error.code);
      }
    }
    return {
      outputs,
      failures,
      sizes: [exact.size, over.size],
      types: [png.type, webp.type],
    };
  });
  console.log(
    '原图字节/格式/失败类别',
    result.sizes.join(','),
    result.types.join(','),
    result.failures.join(','),
  );
  check(
    result.sizes.join() === '8388608,8388609' &&
      result.types.join() === 'image/png,image/webp',
  );
  check(
    result.failures.join() ===
      'ORIGINAL_SIZE,ORIGINAL_PIXELS,ORIGINAL_TYPE,INVALID_ORIGINAL',
  );
  check(result.outputs[3].shape.slice(0, 2).join() === '40,80');
  for (const row of result.outputs.slice(1, 3))
    check(row.shape.join() === '80,40,true');
  const { send, id } = await organizer(local);
  for (const [version, row] of result.outputs.entries()) {
    const buffer = Buffer.from(row.bytes);
    check(!buffer.includes(Buffer.from('Exif')));
    await upload(send, id, buffer, version).put();
  }
  console.log(
    '四份输出通过实际服务端 JPEG 解码，方向校正、白底透明与去除原 EXIF 通过',
  );
});
