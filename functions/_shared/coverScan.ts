import { AuthError } from './authHttp';

export function damaged(): never {
  throw new AuthError(
    422,
    'INVALID_COVER',
    '封面不是完整有效的 JPEG，请重新压缩。',
  );
}

// 限于本服务接受的单扫描、无重启标记、顺序基线 JPEG。按 T.81 附录 C 和 F
// 读取码字和幅值的位数，不计算系数值或像素，像素解码仍交给 jpeg-js。
interface Table {
  limits: Uint32Array;
  offsets: Int32Array;
  symbols: Uint8Array;
}
export type ScanTables = Map<number, Table>;
export type Frame = {
  width: number;
  height: number;
  samples: Map<number, number>;
};

export function readHuffman(
  data: Uint8Array,
  at: number,
  id: number,
  tables: ScanTables,
) {
  if (at + 16 > data.length) damaged();
  const limits = new Uint32Array(16);
  const offsets = new Int32Array(16);
  // 同长度码字连续分配。记录各长度的上界和对应符号下标偏移，保留全 1 码。
  let first = 0;
  let count = 0;
  for (let i = 0; i < 16; i++) {
    const n = data[at + i];
    limits[i] = first + n;
    if (limits[i] >= 1 << (i + 1)) damaged();
    offsets[i] = count - first;
    count += n;
    first = limits[i] * 2;
  }
  at += 16;
  if (!count || count > 256 || at + count > data.length) damaged();
  const symbols = data.subarray(at, at + count);
  for (const code of symbols) {
    if (id < 16 ? code > 11 : (code & 15) > 10) damaged();
  }
  tables.set(id, { limits, offsets, symbols });
  return at + count;
}

class ScanReader {
  private buffer = 0;
  private remaining = 0;
  private readonly bytes: Uint8Array;
  private pos: number;
  constructor(bytes: Uint8Array, start: number) {
    this.bytes = bytes;
    this.pos = start;
  }
  // 只在确实需要下一位时才读新字节。熵数据内的 FF 后必须有填充 00，
  // 不能把未消费的 FF 00 或 EOI 误算成最后一个块的一部分。
  bits(length: number): number {
    while (this.remaining < length) {
      if (this.pos >= this.bytes.length - 2) damaged();
      const next = this.bytes[this.pos++];
      if (next === 255 && this.bytes[this.pos++] !== 0) damaged();
      this.buffer = (this.buffer << 8) | next;
      this.remaining += 8;
    }
    this.remaining -= length;
    return (this.buffer >>> this.remaining) & ((1 << length) - 1);
  }

  symbol(table: Table) {
    let code = 0;
    for (let i = 0; i < 16; i++) {
      code = code * 2 + this.bits(1);
      if (code < table.limits[i]) return table.symbols[code + table.offsets[i]];
    }
    return damaged();
  }

  finish() {
    // 最后一个数据单元结束后只可补足当前字节（0～7 个 1），随后必须立即到 EOI。
    const mask = (1 << this.remaining) - 1;
    if (
      (this.buffer & mask) !== mask ||
      this.pos !== this.bytes.length - 2 ||
      this.bytes[this.pos] !== 255 ||
      this.bytes[this.pos + 1] !== 217
    )
      damaged();
  }
}

function block(reader: ScanReader, dc: Table, ac: Table) {
  reader.bits(reader.symbol(dc));
  let k = 1;
  while (k < 64) {
    const code = reader.symbol(ac);
    if (code === 0) return; // EOB，剩余系数均为零。
    const size = code & 15;
    if (!size && code !== 0xf0) damaged();
    // F0 表示连续 16 个零；其余表示若干个零和一个非零系数。
    k += (code >>> 4) + 1;
    if (k > 64) damaged();
    reader.bits(size);
  }
}

function checkSelectors(frame: Frame, scan: Uint8Array) {
  if (scan[0] !== frame.samples.size || scan.length !== 4 + scan[0] * 2)
    damaged();
  if (scan.at(-3) !== 0 || scan.at(-2) !== 63 || scan.at(-1) !== 0) damaged();
}

function scanOrder(frame: Frame, scan: Uint8Array, tables: ScanTables) {
  checkSelectors(frame, scan);
  const order = [];
  const seen = new Set<number>();
  for (let i = 1; i < scan.length - 3; i += 2) {
    const id = scan[i];
    const sampling = frame.samples.get(id);
    if (!sampling || seen.has(id)) damaged();
    seen.add(id);
    const dc = tables.get(scan[i + 1] >>> 4);
    const ac = tables.get(16 + (scan[i + 1] & 15));
    if (!dc || !ac) damaged();
    const blocks =
      frame.samples.size === 1 ? 1 : (sampling >>> 4) * (sampling & 15);
    order.push({ dc, ac, blocks });
  }
  return order;
}

function mcuCount(frame: Frame) {
  // 灰度非交织扫描每个 MCU 一个 8×8 块；彩色交织扫描由最大水平和垂直采样因子确定网格。
  let w = 1,
    h = 1;
  if (frame.samples.size > 1) {
    for (const sample of frame.samples.values()) {
      w = Math.max(w, sample >>> 4);
      h = Math.max(h, sample & 15);
    }
  }
  return Math.ceil(frame.width / (8 * w)) * Math.ceil(frame.height / (8 * h));
}

export function checkScan(
  bytes: Uint8Array,
  start: number,
  frame: Frame,
  scan: Uint8Array,
  tables: ScanTables,
) {
  const reader = new ScanReader(bytes, start);
  const order = scanOrder(frame, scan, tables);
  const count = mcuCount(frame);
  for (let unit = 0; unit < count; unit++) {
    for (const { dc, ac, blocks } of order) {
      for (let i = 0; i < blocks; i++) block(reader, dc, ac);
    }
  }
  reader.finish();
}
