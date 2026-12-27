import { shareCode } from './shareCode';
import { stamp } from '@/components/campus/helpers';
import type { PublicActivity } from '@/types/publicActivity';

export function drawCode(
  context: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  edge: number,
) {
  const qr = shareCode(value);
  if (!qr) return false;
  const unit = Math.floor(edge / (qr.length + 8));
  const border = Math.floor((edge - unit * qr.length) / 2);
  context.fillStyle = '#fff';
  context.fillRect(x, y, edge, edge);
  context.fillStyle = '#082e2c';
  qr.forEach((row, r) =>
    row.forEach((dark, c) => {
      if (dark)
        context.fillRect(
          x + border + c * unit,
          y + border + r * unit,
          unit,
          unit,
        );
    }),
  );
  return true;
}
function caption(
  ctx: CanvasRenderingContext2D,
  text: string,
  y: number,
  max: number,
) {
  let line = '';
  const input = Array.from(text.replace(/\s+/gu, ' '));
  for (const ch of input) {
    if (ctx.measureText(line + ch).width > 610) {
      if (--max === 0) {
        line = Array.from(line).slice(0, -1).join('') + '…';
        break;
      }
      ctx.fillText(line, 55, y);
      line = '';
      y += 50;
    }
    line += ch;
  }
  ctx.fillText(line, 55, y);
}
async function cover(ctx: CanvasRenderingContext2D, a: PublicActivity) {
  const img = new Image();
  img.src = a.coverUrl ?? '/covers/' + a.category + '.svg';
  try {
    await img.decode();
    // 内置 SVG 只有 640×360 的 viewBox。部分浏览器按 300×150 计算
    // 自然尺寸，用源像素裁剪会只剩左上角。直接把整幅绘入目标矩形。
    if (!a.coverUrl) {
      ctx.drawImage(img, 0, (340 - 405) / 2, 720, 405);
      return;
    }
    const scale = Math.max(720 / img.naturalWidth, 340 / img.naturalHeight);
    const w = 720 / scale,
      h = 340 / scale;
    ctx.drawImage(
      img,
      (img.naturalWidth - w) / 2,
      (img.naturalHeight - h) / 2,
      w,
      h,
      0,
      0,
      720,
      340,
    );
  } catch {
    ctx.fillStyle = '#d3eee2';
    ctx.fillRect(0, 0, 720, 340);
    ctx.fillStyle = '#005747';
    ctx.font = 'bold 55px sans-serif';
    ctx.fillText('荔园活动站', 55, 198);
  }
}

export async function poster(a: PublicActivity, link: string) {
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 950;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法生成海报，可以复制活动链接。');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 720, 950);
  await cover(ctx, a);
  ctx.fillStyle = '#006954';
  ctx.font = 'bold 23px sans-serif';
  ctx.fillText(
    '荔园活动站     /     ' +
      (a.checkInEnabled ? '现场 6 位签到码' : '无需签到'),
    55,
    401,
  );
  ctx.fillStyle = '#123633';
  ctx.font = 'bold 39px sans-serif';
  caption(ctx, a.title, 468, 2);
  ctx.font = '27px sans-serif';
  ctx.fillStyle = '#375652';
  ctx.fillText(stamp(a.startTime) + ' 至 ' + stamp(a.endTime), 55, 575, 610);
  caption(ctx, a.location, 621, 1);
  ctx.fillStyle = '#e5f4ee';
  ctx.fillRect(0, 675, 720, 275);
  if (!drawCode(ctx, link, 442, 691, 242)) {
    ctx.fillStyle = '#005e4c';
    ctx.font = '18px monospace';
    if (link.length > 300) throw new Error('地址过长，请复制活动链接分享。');
    for (let i = 0; i < link.length; i += 50)
      ctx.fillText(link.slice(i, i + 50), 55, 724 + (i / 50) * 34);
    return canvas.toDataURL('image/png');
  }
  ctx.fillStyle = '#005e4c';
  ctx.font = 'bold 33px sans-serif';
  ctx.fillText('扫码查看活动', 55, 803);
  ctx.font = '24px sans-serif';
  ctx.fillText('公开分享码 · 仅供浏览详情', 55, 851);
  return canvas.toDataURL('image/png');
}
