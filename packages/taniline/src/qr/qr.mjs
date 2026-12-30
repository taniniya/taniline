// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
const ECC_PER_BLOCK = {
  L: [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28],
  M: [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26],
};
const NUM_BLOCKS = {
  L: [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8],
  M: [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16],
};
const ALIGNMENT = [
  [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
  [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54],
  [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70],
  [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82],
  [6, 30, 58, 86], [6, 34, 62, 90],
];
const LEVEL_BITS = { L: 0b01, M: 0b00 };
export const MAX_VERSION = 20;

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
}
function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

export function reedSolomonDivisor(degree) {
  const poly = new Uint8Array(degree);
  poly[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < poly.length; j++) {
      poly[j] = gfMul(poly[j], root);
      if (j + 1 < poly.length) poly[j] ^= poly[j + 1];
    }
    root = gfMul(root, 2);
  }
  return poly;
}

export function reedSolomonRemainder(data, divisor) {
  const result = new Uint8Array(divisor.length);
  for (const b of data) {
    const factor = b ^ result[0];
    result.copyWithin(0, 1);
    result[result.length - 1] = 0;
    for (let i = 0; i < result.length; i++) result[i] ^= gfMul(divisor[i], factor);
  }
  return result;
}

class BitBuffer {
  constructor() { this.bits = []; }
  push(value, length) {
    for (let i = length - 1; i >= 0; i--) this.bits.push((value >>> i) & 1);
  }
  get length() { return this.bits.length; }
}

function functionModuleMap(version) {
  const size = version * 4 + 17;
  const map = new Uint8Array(size * size);
  const set = (x, y) => { if (x >= 0 && x < size && y >= 0 && y < size) map[y * size + x] = 1; };
  for (let i = 0; i < size; i++) { set(6, i); set(i, 6); }
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) set(cx + dx, cy + dy);
  };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  const centers = ALIGNMENT[version - 1];
  for (const cy of centers) for (const cx of centers) {
    const corner = (cx === centers[0] && cy === centers[0]) ||
      (cx === centers[0] && cy === centers[centers.length - 1]) ||
      (cx === centers[centers.length - 1] && cy === centers[0]);
    if (corner) continue;
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy);
  }
  for (let i = 0; i < 9; i++) { set(8, i); set(i, 8); }
  for (let i = 0; i < 8; i++) { set(size - 1 - i, 8); set(8, size - 1 - i); }
  set(8, size - 8);
  if (version >= 7) {
    for (let i = 0; i < 6; i++)
      for (let j = 0; j < 3; j++) { set(size - 11 + j, i); set(i, size - 11 + j); }
  }
  return { size, map };
}

export function totalCodewords(version) {
  const { map } = functionModuleMap(version);
  let free = 0;
  for (const v of map) if (!v) free++;
  return Math.floor(free / 8);
}

export function dataCodewords(version, level) {
  return totalCodewords(version) -
    ECC_PER_BLOCK[level][version - 1] * NUM_BLOCKS[level][version - 1];
}

export function blockSpec(version, level) {
  return {
    eccPerBlock: ECC_PER_BLOCK[level][version - 1],
    numBlocks: NUM_BLOCKS[level][version - 1],
    dataCodewords: dataCodewords(version, level),
    totalCodewords: totalCodewords(version),
  };
}

function buildDataCodewords(bytes, version, level) {
  const capacityBits = dataCodewords(version, level) * 8;
  const bb = new BitBuffer();
  bb.push(0b0100, 4);
  bb.push(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) bb.push(b, 8);
  if (bb.length > capacityBits) throw new RangeError("data too long for version");
  bb.push(0, Math.min(4, capacityBits - bb.length));
  bb.push(0, (8 - (bb.length % 8)) % 8);
  for (let pad = 0xec; bb.length < capacityBits; pad ^= 0xec ^ 0x11) bb.push(pad, 8);
  const out = new Uint8Array(capacityBits / 8);
  bb.bits.forEach((bit, i) => { out[i >> 3] |= bit << (7 - (i & 7)); });
  return out;
}

function interleaveWithEcc(data, version, level) {
  const { eccPerBlock, numBlocks } = blockSpec(version, level);
  const shortLen = Math.floor(data.length / numBlocks);
  const longCount = data.length % numBlocks;
  const divisor = reedSolomonDivisor(eccPerBlock);
  const blocks = [];
  let offset = 0;
  for (let i = 0; i < numBlocks; i++) {
    const len = shortLen + (i >= numBlocks - longCount ? 1 : 0);
    const block = data.subarray(offset, offset + len);
    offset += len;
    blocks.push({ data: block, ecc: reedSolomonRemainder(block, divisor) });
  }
  const out = [];
  const maxData = Math.max(...blocks.map((b) => b.data.length));
  for (let i = 0; i < maxData; i++)
    for (const b of blocks) if (i < b.data.length) out.push(b.data[i]);
  for (let i = 0; i < eccPerBlock; i++)
    for (const b of blocks) out.push(b.ecc[i]);
  return Uint8Array.from(out);
}

export function formatBits(level, mask) {
  const data = (LEVEL_BITS[level] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ (((rem >>> 9) & 1) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

export function versionBits(version) {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ (((rem >>> 11) & 1) * 0x1f25);
  return (version << 12) | rem;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function drawFunctionPatterns(modules, isFunction, version) {
  const size = version * 4 + 17;
  const set = (x, y, v) => {
    if (x < 0 || x >= size || y < 0 || y >= size) return;
    modules[y * size + x] = v;
    isFunction[y * size + x] = 1;
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0 ? 1 : 0);
    set(i, 6, i % 2 === 0 ? 1 : 0);
  }
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      set(cx + dx, cy + dy, d !== 2 && d !== 4 ? 1 : 0);
    }
  };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  const centers = ALIGNMENT[version - 1];
  for (const cy of centers) for (const cx of centers) {
    const corner = (cx === centers[0] && cy === centers[0]) ||
      (cx === centers[0] && cy === centers[centers.length - 1]) ||
      (cx === centers[centers.length - 1] && cy === centers[0]);
    if (corner) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1 ? 1 : 0);
    }
  }

  for (let i = 0; i < 9; i++) { set(8, i, 0); set(i, 8, 0); }
  for (let i = 0; i < 8; i++) { set(size - 1 - i, 8, 0); set(8, size - 1 - i, 0); }
  set(8, size - 8, 1);
  if (version >= 7) {
    const bits = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = (bits >>> i) & 1;
      set(size - 11 + (i % 3), Math.floor(i / 3), bit);
      set(Math.floor(i / 3), size - 11 + (i % 3), bit);
    }
  }
}

function drawFormat(modules, version, level, mask) {
  const size = version * 4 + 17;
  const bits = formatBits(level, mask);
  const get = (i) => (bits >>> i) & 1;
  for (let i = 0; i <= 5; i++) modules[i * size + 8] = get(i);
  modules[7 * size + 8] = get(6);
  modules[8 * size + 8] = get(7);
  modules[8 * size + 7] = get(8);
  for (let i = 9; i < 15; i++) modules[8 * size + (14 - i)] = get(i);
  for (let i = 0; i < 8; i++) modules[8 * size + (size - 1 - i)] = get(i);
  for (let i = 8; i < 15; i++) modules[(size - 15 + i) * size + 8] = get(i);
  modules[(size - 8) * size + 8] = 1;
}

function placeData(modules, isFunction, codewords, mask) {
  const size = Math.sqrt(modules.length);
  const totalBits = codewords.length * 8;
  let bitIndex = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (isFunction[y * size + x]) continue;
        let bit = 0;
        if (bitIndex < totalBits) {
          bit = (codewords[bitIndex >> 3] >>> (7 - (bitIndex & 7))) & 1;
          bitIndex++;
        }
        if (MASKS[mask](x, y)) bit ^= 1;
        modules[y * size + x] = bit;
      }
    }
  }
}

function penalty(modules, size) {
  let score = 0;
  const at = (x, y) => modules[y * size + x];

  for (let y = 0; y < size; y++) {
    let runColor = -1, runLen = 0;
    for (let x = 0; x < size; x++) {
      if (at(x, y) === runColor) runLen++;
      else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = at(x, y); runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }
  for (let x = 0; x < size; x++) {
    let runColor = -1, runLen = 0;
    for (let y = 0; y < size; y++) {
      if (at(x, y) === runColor) runLen++;
      else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = at(x, y); runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }

  for (let y = 0; y < size - 1; y++)
    for (let x = 0; x < size - 1; x++) {
      const c = at(x, y);
      if (c === at(x + 1, y) && c === at(x, y + 1) && c === at(x + 1, y + 1)) score += 3;
    }

  const pattern = [1, 0, 1, 1, 1, 0, 1];
  const matchesAt = (get, i) => pattern.every((p, k) => get(i + k) === p);
  for (let y = 0; y < size; y++) {
    const get = (x) => at(x, y);
    for (let x = 0; x + 7 <= size; x++) {
      if (!matchesAt(get, x)) continue;
      let before = 0;
      for (let i = x - 1; i >= 0 && get(i) === 0 && before < 4; i--) before++;
      let after = 0;
      for (let i = x + 7; i < size && get(i) === 0 && after < 4; i++) after++;
      if (before === 4 || x === 0 || after === 4 || x + 7 === size) score += 40;
    }
  }
  for (let x = 0; x < size; x++) {
    const get = (y) => at(x, y);
    for (let y = 0; y + 7 <= size; y++) {
      if (!matchesAt(get, y)) continue;
      let before = 0;
      for (let i = y - 1; i >= 0 && get(i) === 0 && before < 4; i--) before++;
      let after = 0;
      for (let i = y + 7; i < size && get(i) === 0 && after < 4; i++) after++;
      if (before === 4 || y === 0 || after === 4 || y + 7 === size) score += 40;
    }
  }

  let dark = 0;
  for (const v of modules) dark += v;
  const total = size * size;
  const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
  score += Math.max(0, k) * 10;
  return score;
}

export function encodeQr(text, options = {}) {
  const level = options.errorCorrectionLevel ?? "M";
  if (level !== "L" && level !== "M") throw new RangeError(`unsupported level: ${level}`);
  const bytes = new TextEncoder().encode(String(text));
  const minVersion = options.minVersion ?? 1;
  const maxVersion = Math.min(options.maxVersion ?? MAX_VERSION, MAX_VERSION);
  let version = 0;
  for (let v = minVersion; v <= maxVersion; v++) {
    const headerBits = 4 + (v <= 9 ? 8 : 16);
    if (headerBits + bytes.length * 8 <= dataCodewords(v, level) * 8) { version = v; break; }
  }
  if (!version) throw new RangeError(`text too long for QR version ${maxVersion} level ${level}`);
  const data = buildDataCodewords(bytes, version, level);
  const codewords = interleaveWithEcc(data, version, level);
  const size = version * 4 + 17;

  const masksToTry = options.mask === undefined
    ? [0, 1, 2, 3, 4, 5, 6, 7]
    : [options.mask];
  let best = null;
  for (const mask of masksToTry) {
    const modules = new Uint8Array(size * size);
    const isFunction = new Uint8Array(size * size);
    drawFunctionPatterns(modules, isFunction, version);
    placeData(modules, isFunction, codewords, mask);
    drawFormat(modules, version, level, mask);
    const score = penalty(modules, size);
    if (!best || score < best.score) best = { modules, mask, score };
  }
  return {
    version,
    size,
    modules: best.modules,
    mask: best.mask,
    errorCorrectionLevel: level,
  };
}
