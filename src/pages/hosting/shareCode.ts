// 只编码海报上的公开详情 URL。固定 QR 版本 6-L，字节模式，掩码 0。
// 41×41，两个数据块，每块 68 个数据字节、18 个纠错字节。
const size = 41;
function multiply(a: number, b: number) {
  let value = 0;
  while (b) {
    if (b & 1) value ^= a;
    a = (a << 1) ^ (a & 128 ? 0x11d : 0);
    b >>>= 1;
  }
  return value;
}

function parity(block: number[]) {
  // Reed-Solomon 生成多项式按高次到低次排列。
  let poly = [1];
  let root = 1;
  for (let n = 0; n < 18; n++) {
    const next = [...poly, 0];
    poly.forEach((x, i) => {
      next[i + 1] ^= multiply(x, root);
    });
    poly = next;
    root = multiply(root, 2);
  }
  const data = [...block, ...Array<number>(18).fill(0)];
  for (let i = 0; i < block.length; i++) {
    const lead = data[i];
    poly.forEach((x, j) => {
      data[i + j] ^= multiply(lead, x);
    });
  }
  return data.slice(block.length);
}
function words(bytes: Uint8Array) {
  const payload = [0x40 | (bytes.length >> 4), (bytes.length & 15) << 4];
  for (const byte of bytes) {
    payload[payload.length - 1] |= byte >> 4;
    payload.push((byte & 15) << 4);
  }
  let pad = 0xec;
  while (payload.length < 136) {
    payload.push(pad);
    pad ^= 0xec ^ 0x11;
  }
  const left = payload.slice(0, 68),
    right = payload.slice(68);
  const interleave = (a: number[], b: number[]) =>
    a.flatMap((x, i) => [x, b[i]]);
  return [
    ...interleave(left, right),
    ...interleave(parity(left), parity(right)),
  ];
}

function layout() {
  const grid = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
  for (let i = 0; i < size; i++) grid[6][i] = grid[i][6] = 1 - (i % 2);
  function square(x: number, y: number, radius: number) {
    for (let dy = -radius; dy <= radius; dy++) {
      const row = grid[y + dy];
      if (!row) continue;
      for (let dx = -radius; dx <= radius; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        row[x + dx] = Number(radius === 2 ? d !== 1 : d !== 2 && d !== 4);
      }
    }
  }
  square(3, 3, 4);
  square(37, 3, 4);
  square(3, 37, 4);
  square(34, 34, 2);
  // 两份格式信息避开第 6 行和第 6 列的定时图案。
  const bit = (i: number) => (0x77c4 >> i) & 1;
  for (let i = 0; i < 8; i++) {
    grid[i < 6 ? i : i + 1][8] = bit(i);
    grid[8][size - 1 - i] = bit(i);
  }
  for (let i = 8; i < 15; i++) {
    grid[8][i === 8 ? 7 : 14 - i] = bit(i);
    grid[size - 15 + i][8] = bit(i);
  }
  grid[size - 8][8] = 1;
  return grid;
}

export function shareCode(url: string) {
  const bytes = new TextEncoder().encode(url);
  // 长域名不能截断后生成另一个地址，超长时海报直接排印完整链接。
  if (bytes.length > 134) return null;
  const data = words(bytes),
    grid = layout();
  let index = 0,
    up = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let k = 0; k < size; k++) {
      const y = up ? size - 1 - k : k;
      [right, right - 1].forEach((x) => {
        if (grid[y][x] !== -1) return;
        const value = (data[index >> 3] >> (7 - (index % 8))) & 1;
        grid[y][x] = value ^ Number((x + y) % 2 === 0);
        index++;
      });
    }
    up = !up;
  }
  return grid;
}
