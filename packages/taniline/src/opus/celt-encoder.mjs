// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
const EBANDS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 14, 16, 20, 24, 28, 34, 40, 48, 60, 78, 100];
const ALLOC = [[ 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 ], [ 90, 80, 75, 69, 63, 56, 49, 40, 34, 29, 20, 18, 10, 0, 0, 0, 0, 0, 0, 0, 0 ], [ 110, 100, 90, 84, 78, 71, 65, 58, 51, 45, 39, 32, 26, 20, 12, 0, 0, 0, 0, 0, 0 ], [ 118, 110, 103, 93, 86, 80, 75, 70, 65, 59, 53, 47, 40, 31, 23, 15, 4, 0, 0, 0, 0 ], [ 126, 119, 112, 104, 95, 89, 83, 78, 72, 66, 60, 54, 47, 39, 32, 25, 17, 12, 1, 0, 0 ], [ 134, 127, 120, 114, 103, 97, 91, 85, 78, 72, 66, 60, 54, 47, 41, 35, 29, 23, 16, 10, 1 ], [ 144, 137, 130, 124, 113, 107, 101, 95, 88, 82, 76, 70, 64, 57, 51, 45, 39, 33, 26, 15, 1 ], [ 152, 145, 138, 132, 123, 117, 111, 105, 98, 92, 86, 80, 74, 67, 61, 55, 49, 43, 36, 20, 1 ], [ 162, 155, 148, 142, 133, 127, 121, 115, 108, 102, 96, 90, 84, 77, 71, 65, 59, 53, 46, 30, 1 ], [ 172, 165, 158, 152, 143, 137, 131, 125, 118, 112, 106, 100, 94, 87, 81, 75, 69, 63, 56, 45, 20 ], [ 200, 200, 200, 200, 200, 200, 200, 200, 198, 193, 188, 183, 178, 173, 168, 163, 158, 153, 148, 129, 104 ],];
const EPROB = [[ [ 72, 127, 65, 129, 66, 128, 65, 128, 64, 128, 62, 128, 64, 128, 64, 128, 92, 78, 92, 79, 92, 78, 90, 79, 116, 41, 115, 40, 114, 40, 132, 26, 132, 26, 145, 17, 161, 12, 176, 10, 177, 11 ], [ 24, 179, 48, 138, 54, 135, 54, 132, 53, 134, 56, 133, 55, 132, 55, 132, 61, 114, 70, 96, 74, 88, 75, 88, 87, 74, 89, 66, 91, 67, 100, 59, 108, 50, 120, 40, 122, 37, 97, 43, 78, 50 ] ], [ [ 83, 78, 84, 81, 88, 75, 86, 74, 87, 71, 90, 73, 93, 74, 93, 74, 109, 40, 114, 36, 117, 34, 117, 34, 143, 17, 145, 18, 146, 19, 162, 12, 165, 10, 178, 7, 189, 6, 190, 8, 177, 9 ], [ 23, 178, 54, 115, 63, 102, 66, 98, 69, 99, 74, 89, 71, 91, 73, 91, 78, 89, 86, 80, 92, 66, 93, 64, 102, 59, 103, 60, 104, 60, 117, 52, 123, 44, 138, 35, 133, 31, 97, 38, 77, 45 ] ], [ [ 61, 90, 93, 60, 105, 42, 107, 41, 110, 45, 116, 38, 113, 38, 112, 38, 124, 26, 132, 27, 136, 19, 140, 20, 155, 14, 159, 16, 158, 18, 170, 13, 177, 10, 187, 8, 192, 6, 175, 9, 159, 10 ], [ 21, 178, 59, 110, 71, 86, 75, 85, 84, 83, 91, 66, 88, 73, 87, 72, 92, 75, 98, 72, 105, 58, 107, 54, 115, 52, 114, 55, 112, 56, 129, 51, 132, 40, 150, 33, 140, 29, 98, 35, 77, 42 ] ], [ [ 42, 121, 96, 66, 108, 43, 111, 40, 117, 44, 123, 32, 120, 36, 119, 33, 127, 33, 134, 34, 139, 21, 147, 23, 152, 20, 158, 25, 154, 26, 166, 21, 173, 16, 184, 13, 184, 10, 150, 13, 139, 15 ], [ 22, 178, 63, 114, 74, 82, 84, 83, 92, 82, 103, 62, 96, 72, 96, 67, 101, 73, 107, 72, 113, 55, 118, 52, 125, 52, 118, 52, 117, 55, 135, 49, 137, 39, 157, 32, 145, 29, 97, 33, 77, 40 ] ],];
const EMEANS = [6.4375, 6.25, 5.75, 5.3125, 5.0625, 4.8125, 4.5, 4.375, 4.875, 4.6875, 4.5625, 4.4375, 4.875, 4.625, 4.3125, 4.5, 4.375, 4.625, 4.75, 4.4375, 3.75];
const LOGN = [0, 0, 0, 0, 0, 0, 0, 0, 8, 8, 8, 8, 16, 16, 16, 21, 21, 24, 29, 34, 36];
const CACHE_INDEX = [-1, -1, -1, -1, -1, -1, -1, -1, 0, 0, 0, 0, 41, 41, 41, 82, 82, 123, 164, 200, 222, 0, 0, 0, 0, 0, 0, 0, 0, 41, 41, 41, 41, 123, 123, 123, 164, 164, 240, 266, 283, 295, 41, 41, 41, 41, 41, 41, 41, 41, 123, 123, 123, 123, 240, 240, 240, 266, 266, 305, 318, 328, 336, 123, 123, 123, 123, 123, 123, 123, 123, 240, 240, 240, 240, 305, 305, 305, 318, 318, 343, 351, 358, 364, 240, 240, 240, 240, 240, 240, 240, 240, 305, 305, 305, 305, 343, 343, 343, 351, 351, 370, 376, 382, 387];
const CACHE_BITS = [40, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 40, 15, 23, 28, 31, 34, 36, 38, 39, 41, 42, 43, 44, 45, 46, 47, 47, 49, 50, 51, 52, 53, 54, 55, 55, 57, 58, 59, 60, 61, 62, 63, 63, 65, 66, 67, 68, 69, 70, 71, 71, 40, 20, 33, 41, 48, 53, 57, 61, 64, 66, 69, 71, 73, 75, 76, 78, 80, 82, 85, 87, 89, 91, 92, 94, 96, 98, 101, 103, 105, 107, 108, 110, 112, 114, 117, 119, 121, 123, 124, 126, 128, 40, 23, 39, 51, 60, 67, 73, 79, 83, 87, 91, 94, 97, 100, 102, 105, 107, 111, 115, 118, 121, 124, 126, 129, 131, 135, 139, 142, 145, 148, 150, 153, 155, 159, 163, 166, 169, 172, 174, 177, 179, 35, 28, 49, 65, 78, 89, 99, 107, 114, 120, 126, 132, 136, 141, 145, 149, 153, 159, 165, 171, 176, 180, 185, 189, 192, 199, 205, 211, 216, 220, 225, 229, 232, 239, 245, 251, 21, 33, 58, 79, 97, 112, 125, 137, 148, 157, 166, 174, 182, 189, 195, 201, 207, 217, 227, 235, 243, 251, 17, 35, 63, 86, 106, 123, 139, 152, 165, 177, 187, 197, 206, 214, 222, 230, 237, 250, 25, 31, 55, 75, 91, 105, 117, 128, 138, 146, 154, 161, 168, 174, 180, 185, 190, 200, 208, 215, 222, 229, 235, 240, 245, 255, 16, 36, 65, 89, 110, 128, 144, 159, 173, 185, 196, 207, 217, 226, 234, 242, 250, 11, 41, 74, 103, 128, 151, 172, 191, 209, 225, 241, 255, 9, 43, 79, 110, 138, 163, 186, 207, 227, 246, 12, 39, 71, 99, 123, 144, 164, 182, 198, 214, 228, 241, 253, 9, 44, 81, 113, 142, 168, 192, 214, 235, 255, 7, 49, 90, 127, 160, 191, 220, 247, 6, 51, 95, 134, 170, 203, 234, 7, 47, 87, 123, 155, 184, 212, 237, 6, 52, 97, 137, 174, 208, 240, 5, 57, 106, 151, 192, 231, 5, 59, 111, 158, 202, 243, 5, 55, 103, 147, 187, 224, 5, 60, 113, 161, 206, 248, 4, 65, 122, 175, 224, 4, 67, 127, 182, 234];
const CACHE_CAPS = [224, 224, 224, 224, 224, 224, 224, 224, 160, 160, 160, 160, 185, 185, 185, 178, 178, 168, 134, 61, 37, 224, 224, 224, 224, 224, 224, 224, 224, 240, 240, 240, 240, 207, 207, 207, 198, 198, 183, 144, 66, 40, 160, 160, 160, 160, 160, 160, 160, 160, 185, 185, 185, 185, 193, 193, 193, 183, 183, 172, 138, 64, 38, 240, 240, 240, 240, 240, 240, 240, 240, 207, 207, 207, 207, 204, 204, 204, 193, 193, 180, 143, 66, 40, 185, 185, 185, 185, 185, 185, 185, 185, 193, 193, 193, 193, 193, 193, 193, 183, 183, 172, 138, 65, 39, 207, 207, 207, 207, 207, 207, 207, 207, 204, 204, 204, 204, 201, 201, 201, 188, 188, 176, 141, 66, 40, 193, 193, 193, 193, 193, 193, 193, 193, 193, 193, 193, 193, 194, 194, 194, 184, 184, 173, 139, 65, 39, 204, 204, 204, 204, 204, 204, 204, 204, 201, 201, 201, 201, 198, 198, 198, 187, 187, 175, 140, 66, 40];
const WINDOW = [2, 20, 55, 108, 178, 266, 372, 494, 635, 792, 966, 1157, 1365, 1590, 1831, 2089, 2362, 2651, 2956, 3276, 3611, 3961, 4325, 4703, 5094, 5499, 5916, 6346, 6788, 7241, 7705, 8179, 8663, 9156, 9657, 10167, 10684, 11207, 11736, 12271, 12810, 13353, 13899, 14447, 14997, 15547, 16098, 16648, 17197, 17744, 18287, 18827, 19363, 19893, 20418, 20936, 21447, 21950, 22445, 22931, 23407, 23874, 24330, 24774, 25208, 25629, 26039, 26435, 26819, 27190, 27548, 27893, 28224, 28541, 28845, 29135, 29411, 29674, 29924, 30160, 30384, 30594, 30792, 30977, 31151, 31313, 31463, 31602, 31731, 31849, 31958, 32057, 32148, 32229, 32303, 32370, 32429, 32481, 32528, 32568, 32604, 32634, 32661, 32683, 32701, 32717, 32729, 32740, 32748, 32754, 32758, 32762, 32764, 32766, 32767, 32767, 32767, 32767, 32767, 32767];
const LOG2FRAC = [0, 8, 13, 16, 19, 21, 23, 24, 26, 27, 28, 29, 30, 31, 32, 32, 33, 34, 34, 35, 36, 36, 37, 37];
const TF = [[ 0, -1, 0, -1, 0, -1, 0, -1 ], [ 0, -1, 0, -2, 1, 0, 1, -1 ], [ 0, -2, 0, -3, 2, 0, 1, -1 ], [ 0, -2, 0, -3, 3, 0, 1, -1 ]];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const truncDiv = (a, b) => Math.trunc(a / b);

function ilog(v) {
  let n = 0;
  let x = v >>> 0;
  while (x !== 0) {
    x >>>= 1;
    n += 1;
  }
  return n;
}

class RangeEncoder {
  constructor(size) {
    this.size = size;
    this.buf = new Uint8Array(size).fill(0xff);
    this.endBytes = [];
    this.endWindow = 0;
    this.nendBits = 0;
    this.nbitsTotal = 33;
    this.rng = 0x80000000;
    this.low = 0;
    this.shift = 0;
    this.L = 0n;
    this.error = false;
  }

  unitShift() {
    return 8 * this.size + 64 - 31 - 8 * this.shift;
  }

  normalize() {
    while (this.rng <= 1 << 23) {
      this.low = ((this.low << 8) & 0x7fffffff) >>> 0;
      this.rng = (this.rng << 8) >>> 0;
      this.nbitsTotal += 8;
      this.shift += 1;
      if (this.unitShift() < 0) this.error = true;
    }
  }

  tell() {
    return this.nbitsTotal - ilog(this.rng);
  }

  tellFrac() {
    let lg = ilog(this.rng);
    let r = this.rng >>> (lg - 16);
    for (let i = 0; i < 3; i++) {
      r = Math.floor((r * r) / 32768);
      lg = 2 * lg + (r >> 16);
      if (r >> 16 !== 0) r >>= 1;
    }
    return (this.nbitsTotal << 3) - lg;
  }

  narrow(offset, width) {
    const us = this.unitShift();
    if (us < 0 || width <= 0) {
      this.error = true;
      return;
    }
    this.L += BigInt(offset) << BigInt(us);
    this.low = (this.low + offset) >>> 0;
    this.rng = width >>> 0;
    this.normalize();
  }

  encode(fl, fh, ft) {
    const ext = Math.floor(this.rng / ft);
    this.narrow(ext * (ft - fh), fl > 0 ? ext * (fh - fl) : this.rng - ext * (ft - fh));
  }

  bitLogp(val, logp) {
    const r = this.rng >>> logp;
    if (val) this.narrow(0, r);
    else this.narrow(r, this.rng - r);
  }

  icdf(s, table, ftb) {
    const r = this.rng >>> ftb;
    this.narrow(
      r * table[s],
      s === 0 ? this.rng - r * table[0] : r * (table[s - 1] - table[s]),
    );
  }

  bits(val, n) {
    if (n === 0) return;
    this.endWindow = (this.endWindow | (val << this.nendBits)) >>> 0;
    this.nendBits += n;
    while (this.nendBits >= 8) {
      this.endBytes.push(this.endWindow & 255);
      this.endWindow >>>= 8;
      this.nendBits -= 8;
    }
    this.nbitsTotal += n;
  }

  uint(val, ftIn) {
    if (ftIn <= 1) return;
    let ft = ftIn - 1;
    let ftb = ilog(ft);
    if (ftb > 8) {
      ftb -= 8;
      const ft2 = (ft >>> ftb) + 1;
      this.encode(val >>> ftb, (val >>> ftb) + 1, ft2);
      this.bits(val & ((1 << ftb) - 1), ftb);
    } else {
      this.encode(val, val + 1, ft + 1);
    }
  }

  laplace(val, fs0, decay) {
    if (val === 0) {
      this.encode(0, fs0, 32768);
      return;
    }
    const mag = Math.abs(val);
    let fl = fs0;
    let fs = truncDiv((32768 - 32 - fl) * (16384 - decay), 32768) + 1;
    for (let m = 1; m < mag; m++) {
      if (fs > 1) {
        fl += 2 * fs;
        fs = truncDiv((2 * fs - 2) * decay, 32768) + 1;
      } else {
        fl += 2;
      }
    }
    if (val < 0) this.encode(fl, Math.min(fl + fs, 32768), 32768);
    else this.encode(fl + fs, Math.min(fl + 2 * fs, 32768), 32768);
  }

  done() {
    if (this.nendBits > 0) {
      this.endBytes.push(this.endWindow & 255);
      this.nendBits = 0;
    }
    let v = this.L;
    const us = this.unitShift();
    if (us >= 1) v += BigInt(this.rng) << BigInt(us - 1);
    v >>= 64n;
    for (let i = this.size - 1; i >= 0; i--) {
      this.buf[i] = ~Number(v & 255n);
      v >>= 8n;
    }
    for (let i = 0; i < this.endBytes.length; i++) {
      this.buf[this.size - 1 - i] = this.endBytes[i];
    }
    if (this.endBytes.length > this.size) this.error = true;
    return this.buf;
  }
}

const getPulses = (i) => (i < 8 ? i : (8 + (i & 7)) << ((i >> 3) - 1));

function cacheIndex(band, lm) {
  const v = CACHE_INDEX[(lm + 1) * 21 + band];
  return v < 0 ? 0 : v;
}

function bits2Pulses(band, lm, bitsIn) {
  const base = cacheIndex(band, lm);
  let lo = 0;
  let hi = CACHE_BITS[base];
  const bits = bitsIn - 1;
  for (let i = 0; i < 6; i++) {
    const mid = (lo + hi + 1) >> 1;
    if (CACHE_BITS[base + mid] >= bits) hi = mid;
    else lo = mid;
  }
  const lov = lo === 0 ? -1 : CACHE_BITS[base + lo];
  return bits - lov <= CACHE_BITS[base + hi] - bits ? lo : hi;
}

function pulses2Bits(band, lm, q) {
  return q === 0 ? 0 : CACHE_BITS[cacheIndex(band, lm) + q] + 1;
}

const fracMul16 = (a, b) => (16384 + a * b) >> 15;

function bitexactCos(x) {
  let x2 = (4096 + x * x) >> 13;
  x2 = 32767 - x2 + fracMul16(x2, -7651 + fracMul16(x2, 8277 + fracMul16(-626, x2)));
  return 1 + x2;
}

function bitexactLog2Tan(isinIn, icosIn) {
  const lc = ilog(Math.max(icosIn, 1));
  const ls = ilog(Math.max(isinIn, 1));
  const icos = icosIn << (15 - lc);
  const isin = isinIn << (15 - ls);
  return (
    (ls - lc) * 2048 +
    fracMul16(isin, fracMul16(isin, -2597) + 7932) -
    fracMul16(icos, fracMul16(icos, -2597) + 7932)
  );
}

function computeQn(n, b, offset, pulseCap, stereo) {
  const table = [16384, 17866, 19483, 21247, 23170, 25267, 27554, 30048];
  let n2 = 2 * n - 1;
  if (stereo && n === 2) n2 -= 1;
  let qb = Math.min(b - pulseCap - 32, truncDiv(b + n2 * offset, n2));
  qb = Math.min(qb, 64);
  if (qb < 4) return 1;
  const qn = table[qb & 7] >> (14 - (qb >> 3));
  return ((qn + 1) >> 1) << 1;
}

function renorm(x, gain) {
  let e = 1e-15;
  for (const v of x) e += v * v;
  const g = gain / Math.sqrt(e);
  for (let i = 0; i < x.length; i++) x[i] *= g;
}

function pulseCounts(n, kIn) {
  const u = new Uint32Array(kIn + 2);
  let prev = new Uint32Array(kIn + 2);
  prev[0] = 1;
  for (let nn = 1; nn <= n; nn++) {
    u[0] = 0;
    for (let kk = 1; kk <= kIn + 1; kk++) {
      u[kk] = (prev[kk] + u[kk - 1] + prev[kk - 1]) >>> 0;
    }
    prev.set(u);
  }
  return u;
}

function pulseTable(n, kIn) {
  const rows = [new Uint32Array(kIn + 2)];
  rows[0][0] = 1;
  for (let m = 1; m <= n; m++) {
    const row = new Uint32Array(kIn + 2);
    const prev = rows[m - 1];
    for (let t = 1; t <= kIn + 1; t++) {
      row[t] = (prev[t] + row[t - 1] + prev[t - 1]) >>> 0;
    }
    rows.push(row);
  }
  return rows;
}

function encodePulsesIndex(iy, kIn) {
  let idx = 0;
  let k = kIn;
  const n = iy.length;
  const rows = pulseTable(n, kIn);
  for (let j = 0; j < n; j++) {
    const u = rows[n - j];
    const y = iy[j];
    if (y < 0) idx += u[k + 1];
    const yj = Math.abs(y);
    idx += u[k - yj];
    k -= yj;
  }
  return idx;
}

function quantizePulses(x, k) {
  const iy = new Int32Array(x.length);
  let dot = 0;
  let ryy = 0;
  for (let p = 0; p < k; p++) {
    let best = 0;
    let bestScore = -Infinity;
    for (let i = 0; i < x.length; i++) {
      const num = dot + Math.abs(x[i]);
      const score = (num * num) / (ryy + 2 * Math.abs(iy[i]) + 1);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    const s = x[best] < 0 ? -1 : 1;
    iy[best] += s;
    dot += Math.abs(x[best]);
    ryy += 2 * Math.abs(iy[best]) - 1;
  }
  return iy;
}

function rotationParams(x, stride, k, spread) {
  const factors = [15, 10, 5];
  const factor = factors[spread - 1];
  const gain = x.length / (x.length + factor * k);
  const theta = 0.5 * gain * gain;
  const cc = Math.cos(0.5 * Math.PI * theta);
  const ss = Math.cos(0.5 * Math.PI * (1 - theta));
  let stride2 = 0;
  if (x.length >= 8 * stride) {
    stride2 = 1;
    while ((stride2 * stride2 + stride2) * stride + (stride >> 2) < x.length) {
      stride2 += 1;
    }
  }
  return { cc, ss, stride2 };
}

function expRotation1(x, stride, cc, ss) {
  if (x.length <= stride) return;
  for (let i = 0; i < x.length - stride; i++) {
    const x1 = x[i];
    const x2 = x[i + stride];
    x[i + stride] = cc * x2 + ss * x1;
    x[i] = cc * x1 - ss * x2;
  }
  if (x.length > 2 * stride) {
    for (let j = x.length - 2 * stride - 1; j >= 0; j--) {
      const x1 = x[j];
      const x2 = x[j + stride];
      x[j + stride] = cc * x2 + ss * x1;
      x[j] = cc * x1 - ss * x2;
    }
  }
}

function expRotation(x, stride, k, spread) {
  if (2 * k >= x.length || spread === 0) return;
  const { cc, ss, stride2 } = rotationParams(x, stride, k, spread);
  const sub = x.length / stride;
  for (let i = 0; i < stride; i++) {
    const xs = x.subarray(i * sub, (i + 1) * sub);
    if (stride2 !== 0) expRotation1(xs, stride2, ss, cc);
    expRotation1(xs, 1, cc, ss);
  }
}

function inverseExpRotation1(x, stride, cc, ss) {
  if (x.length <= stride) return;
  if (x.length > 2 * stride) {
    for (let j = 0; j <= x.length - 2 * stride - 1; j++) {
      const x1 = x[j];
      const x2 = x[j + stride];
      x[j + stride] = cc * x2 - ss * x1;
      x[j] = cc * x1 + ss * x2;
    }
  }
  for (let i = x.length - stride - 1; i >= 0; i--) {
    const x1 = x[i];
    const x2 = x[i + stride];
    x[i + stride] = cc * x2 - ss * x1;
    x[i] = cc * x1 + ss * x2;
  }
}

function inverseExpRotation(x, stride, k, spread) {
  if (2 * k >= x.length || spread === 0) return;
  const { cc, ss, stride2 } = rotationParams(x, stride, k, spread);
  const sub = x.length / stride;
  for (let i = 0; i < stride; i++) {
    const xs = x.subarray(i * sub, (i + 1) * sub);
    inverseExpRotation1(xs, 1, cc, ss);
    if (stride2 !== 0) inverseExpRotation1(xs, stride2, ss, cc);
  }
}

class BandEncoder {
  constructor(re, { spread, seed }) {
    this.re = re;
    this.band = 0;
    this.spread = spread;
    this.tf = 0;
    this.remaining = 0;
    this.seed = seed >>> 0;
  }

  nextSeed() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed;
  }

  encodeTheta(x, n, bb, b0, lm, bRef, fillRef) {
    const pulseCap = LOGN[this.band] + lm * 8;
    const offset = (pulseCap >> 1) - 4;
    const qn = computeQn(n, bRef.value, offset, pulseCap, false);
    const tell = this.re.tellFrac();
    let itheta = 0;
    if (qn !== 1) {
      let eMid = 0;
      let eSide = 0;
      for (let i = 0; i < n; i++) eMid += x[i] * x[i];
      for (let i = n; i < 2 * n; i++) eSide += x[i] * x[i];
      const desired =
        eMid + eSide <= 0
          ? 0
          : (Math.atan2(Math.sqrt(eSide), Math.sqrt(eMid)) / (Math.PI / 2)) * 16384;
      const raw = clamp(Math.round((desired * qn) / 16384), 0, qn);
      if (b0 > 1) {
        this.re.uint(raw, qn + 1);
      } else {
        const half = qn >> 1;
        const ft = (half + 1) * (half + 1);
        let fl = 0;
        for (let i = 0; i < raw; i++) fl += i <= half ? i + 1 : qn + 1 - i;
        const fs = raw <= half ? raw + 1 : qn + 1 - raw;
        this.re.encode(fl, fl + fs, ft);
      }
      itheta = Math.floor((raw * 16384) / qn);
    }
    const qalloc = this.re.tellFrac() - tell;
    bRef.value -= qalloc;
    let imid = 0;
    let iside = 0;
    let delta = 0;
    if (itheta === 0) {
      fillRef.value &= (1 << bb) - 1;
      imid = 32767;
      delta = -16384;
    } else if (itheta === 16384) {
      fillRef.value &= ((1 << bb) - 1) << bb;
      iside = 32767;
      delta = 16384;
    } else {
      imid = bitexactCos(itheta);
      iside = bitexactCos(16384 - itheta);
      delta = fracMul16((n - 1) << 7, bitexactLog2Tan(iside, imid));
    }
    return { imid, iside, delta, itheta, qalloc };
  }

  quantPartition(x, bIn, bbIn, lowband, lmIn, gain, fillIn) {
    let b = bIn;
    let bb = bbIn;
    let lm = lmIn;
    let fill = fillIn;
    const b0 = bb;
    const cacheBase = cacheIndex(this.band, lm);
    if (lm !== -1 && b > CACHE_BITS[cacheBase + CACHE_BITS[cacheBase]] + 12 && x.length > 2) {
      const n = x.length >> 1;
      lm -= 1;
      if (bb === 1) fill = (fill & 1) | (fill << 1);
      bb = (bb + 1) >> 1;
      const bRef = { value: b };
      const fillRef = { value: fill };
      const sp = this.encodeTheta(x, n, bb, b0, lm, bRef, fillRef);
      b = bRef.value;
      fill = fillRef.value;
      const mid = sp.imid / 32768;
      const side = sp.iside / 32768;
      let delta = sp.delta;
      if (b0 > 1 && (sp.itheta & 0x3fff) !== 0) {
        if (sp.itheta > 8192) delta -= delta >> (4 - lm);
        else delta = Math.min(0, delta + ((n << 3) >> (5 - lm)));
      }
      let mbits = Math.max(0, Math.min(b, truncDiv(b - delta, 2)));
      let sbits = b - mbits;
      this.remaining -= sp.qalloc;
      const lb2 = lowband ? lowband.subarray(n) : null;
      let rebalance = this.remaining;
      let cm;
      if (mbits >= sbits) {
        cm = this.quantPartition(x.subarray(0, n), mbits, bb, lowband, lm, gain * mid, fill);
        rebalance = mbits - (rebalance - this.remaining);
        if (rebalance > 24 && sp.itheta !== 0) sbits += rebalance - 24;
        cm |=
          this.quantPartition(x.subarray(n), sbits, bb, lb2, lm, gain * side, fill >> bb) <<
          (b0 >> 1);
      } else {
        cm =
          this.quantPartition(x.subarray(n), sbits, bb, lb2, lm, gain * side, fill >> bb) <<
          (b0 >> 1);
        rebalance = sbits - (rebalance - this.remaining);
        if (rebalance > 24 && sp.itheta !== 16384) mbits += rebalance - 24;
        cm |= this.quantPartition(x.subarray(0, n), mbits, bb, lowband, lm, gain * mid, fill);
      }
      return cm;
    }
    let q = bits2Pulses(this.band, lm, b);
    let currBits = pulses2Bits(this.band, lm, q);
    this.remaining -= currBits;
    while (this.remaining < 0 && q > 0) {
      this.remaining += currBits;
      q -= 1;
      currBits = pulses2Bits(this.band, lm, q);
      this.remaining -= currBits;
    }
    if (q !== 0) {
      const k = getPulses(q);
      let norm = 0;
      for (const v of x) norm += v * v;
      norm = Math.sqrt(norm);
      const v = new Float32Array(x.length);
      if (norm > 0) {
        for (let i = 0; i < x.length; i++) v[i] = x[i] / norm;
      }
      inverseExpRotation(v, bb, k, this.spread);
      const iy = quantizePulses(v, k);
      const u = pulseCounts(x.length, k);
      const total = (u[k] + u[k + 1]) >>> 0;
      if (total >= 2) this.re.uint(encodePulsesIndex(iy, k), total);
      let ryy = 0;
      for (const t of iy) ryy += t * t;
      const g = gain / Math.sqrt(ryy);
      const d = new Float32Array(x.length);
      for (let i = 0; i < x.length; i++) d[i] = g * iy[i];
      expRotation(d, bb, k, this.spread);
      x.set(d);
      if (bb <= 1) return 1;
      const n0 = x.length / bb;
      let mask = 0;
      for (let bi = 0; bi < bb; bi++) {
        for (let j = 0; j < n0; j++) {
          if (iy[bi * n0 + j] !== 0) {
            mask |= 1 << bi;
            break;
          }
        }
      }
      return mask;
    }
    const cmMask = (1 << bb) - 1;
    fill &= cmMask;
    if (fill === 0) {
      x.fill(0);
      return 0;
    }
    let cm;
    if (lowband) {
      for (let i = 0; i < x.length; i++) {
        const tmp = this.nextSeed() & 0x8000 ? 1 / 256 : -1 / 256;
        x[i] = lowband[i] + tmp;
      }
      cm = fill;
    } else {
      for (let i = 0; i < x.length; i++) {
        x[i] = (this.nextSeed() | 0) >> 20;
      }
      cm = cmMask;
    }
    renorm(x, gain);
    return cm;
  }

  quantBand(x, b, bb, lowband, lm, lowbandOut, gain, fill) {
    const n0 = x.length;
    if (n0 === 1) {
      let sign = 0;
      if (this.remaining >= 8) {
        sign = x[0] < 0 ? 1 : 0;
        this.re.bits(sign, 1);
        this.remaining -= 8;
      }
      x[0] = sign ? -1 : 1;
      if (lowbandOut) lowbandOut[0] = x[0];
      return 1;
    }
    const lb = lowband ? Float32Array.from(lowband.subarray(0, n0)) : null;
    const cm = this.quantPartition(x, b, bb, lb, lm, gain, fill);
    if (lowbandOut) {
      const s = Math.sqrt(n0);
      for (let i = 0; i < n0; i++) lowbandOut[i] = s * x[i];
    }
    return cm & ((1 << bb) - 1);
  }
}

const mdctMatrices = new Map();
function mdctMatrix(n, kmax) {
  const key = n * 10000 + kmax;
  let mat = mdctMatrices.get(key);
  if (!mat) {
    const table = new Float64Array(8 * n);
    for (let i = 0; i < 8 * n; i++) table[i] = Math.cos((Math.PI * i) / (4 * n));
    const period = 8 * n;
    const a0 = 2 * n - 119;
    mat = new Float32Array(kmax * (n + 120));
    for (let k = 0; k < kmax; k++) {
      const odd = 2 * k + 1;
      let idx = (((a0 * odd) % period) + period) % period;
      const step = (2 * odd) % period;
      const base = k * (n + 120);
      for (let nn = 0; nn < n + 120; nn++) {
        mat[base + nn] = table[idx];
        idx += step;
        if (idx >= period) idx -= period;
      }
    }
    mdctMatrices.set(key, mat);
  }
  return mat;
}

const BANDWIDTHS = {
  narrowband: { base: 16, endBand: 13 },
  wideband: { base: 20, endBand: 17 },
  superwideband: { base: 24, endBand: 19 },
  fullband: { base: 28, endBand: 21 },
};

export class CeltEncoder {
  constructor({ channels = 1, bitrate = 32000, frameDurationMs = 20, bandwidth = "fullband" } = {}) {
    if (channels !== 1) {
      throw new RangeError("CeltEncoder currently supports mono only");
    }
    const lmByDuration = { 2.5: 0, 5: 1, 10: 2, 20: 3 };
    if (!(frameDurationMs in lmByDuration)) {
      throw new RangeError("frameDurationMs must be 2.5, 5, 10 or 20");
    }
    if (!(bandwidth in BANDWIDTHS)) {
      throw new RangeError(`unknown bandwidth: ${bandwidth}`);
    }
    this.channels = channels;
    this.sampleRate = 48000;
    this.frameDurationMs = frameDurationMs;
    this.lm = lmByDuration[frameDurationMs];
    this.frameSize = 120 << this.lm;
    this.bandwidth = bandwidth;
    this.config = BANDWIDTHS[bandwidth].base + this.lm;
    this.endBand = BANDWIDTHS[bandwidth].endBand;
    this.setBitrate(bitrate);
    this.reset();
  }

  setBitrate(bitrate) {
    if (!Number.isFinite(bitrate) || bitrate <= 0) {
      throw new RangeError("bitrate must be positive");
    }
    this.bitrate = bitrate;
    this.packetBytes = clamp(
      Math.round((bitrate * this.frameDurationMs) / 1000 / 8),
      4,
      1275,
    );
  }

  reset() {
    this.energy = new Float32Array(42);
    this.prev1 = new Float32Array(42);
    this.prev2 = new Float32Array(42);
    this.prevTail = new Float32Array(120);
    this.prevSample = 0;
    this.seed = 0;
    this.firstFrame = true;
  }

  encode(pcm) {
    if (!(pcm instanceof Float32Array) && !(pcm instanceof Int16Array)) {
      throw new TypeError("pcm must be a Float32Array or Int16Array");
    }
    if (pcm.length !== this.frameSize * this.channels) {
      throw new RangeError(
        `expected ${this.frameSize * this.channels} samples, got ${pcm.length}`,
      );
    }
    const frame = new Float32Array(this.frameSize);
    let peak = 0;
    for (let i = 0; i < this.frameSize; i++) {
      const v = pcm instanceof Int16Array ? pcm[i] / 32768 : pcm[i];
      frame[i] = clamp(v, -1, 1);
      peak = Math.max(peak, Math.abs(frame[i]));
    }
    const pre = new Float32Array(this.frameSize);
    for (let i = 0; i < this.frameSize; i++) {
      pre[i] = frame[i] - 0.8500061 * this.prevSample;
      this.prevSample = frame[i];
    }
    const segment = new Float32Array(this.frameSize + 120);
    segment.set(this.prevTail, 0);
    segment.set(pre, 120);
    this.prevTail.set(pre.subarray(this.frameSize - 120));

    const toc = (this.config << 3) | 0;
    if (peak < 0.0005) {
      const re = new RangeEncoder(2);
      re.bitLogp(1, 15);
      const body = re.done();
      this.energy.fill(-28);
      this.prev2.set(this.prev1);
      this.prev1.set(this.energy);
      this.firstFrame = false;
      const packet = new Uint8Array(1 + body.length);
      packet[0] = toc;
      packet.set(body, 1);
      return packet;
    }

    const coeffs = this.mdct(segment);
    const body = this.encodeFrame(coeffs, this.packetBytes - 1);
    const packet = new Uint8Array(1 + body.length);
    packet[0] = toc;
    packet.set(body, 1);
    return packet;
  }

  mdct(segment) {
    const n = this.frameSize;
    const mm = 1 << this.lm;
    const kmax = EBANDS[this.endBand] * mm;
    const mat = mdctMatrix(n, kmax);
    const windowed = new Float64Array(n + 120);
    for (let nn = 0; nn < n + 120; nn++) {
      let w = 1;
      if (nn < 120) w = WINDOW[nn] / 32768;
      else if (nn >= n) w = WINDOW[n + 119 - nn] / 32768;
      windowed[nn] = segment[nn] * w;
    }
    const coeffs = new Float32Array(960);
    const scale = (32768 * 2) / n;
    const len = n + 120;
    for (let k = 0; k < kmax; k++) {
      const base = k * len;
      let sum = 0;
      for (let nn = 0; nn < len; nn++) {
        sum += windowed[nn] * mat[base + nn];
      }
      coeffs[k] = scale * sum;
    }
    return coeffs;
  }

  encodeFrame(coeffs, frameBytes) {
    const lm = this.lm;
    const endBand = this.endBand;
    const channels = 1;
    const framebits = frameBytes * 8;
    const mm = 1 << lm;
    const re = new RangeEncoder(frameBytes);

    const bandNorm = new Float64Array(21);
    const target = new Float64Array(21);
    for (let bi = 0; bi < endBand; bi++) {
      const xo = EBANDS[bi] * mm;
      const n = (EBANDS[bi + 1] - EBANDS[bi]) * mm;
      let e = 0;
      for (let j = 0; j < n; j++) e += coeffs[xo + j] * coeffs[xo + j];
      bandNorm[bi] = Math.sqrt(e);
      target[bi] =
        bandNorm[bi] > 0 ? clamp(Math.log2(bandNorm[bi]) - EMEANS[bi], -16, 16) : -16;
    }

    let consumed = re.tell();
    if (consumed === 1) re.bitLogp(0, 15);
    consumed = re.tell();
    if (consumed + 16 <= framebits) {
      re.bitLogp(0, 1);
      consumed = re.tell();
    }
    const transient = false;
    const blocks = 1;
    if (lm !== 0 && consumed + 3 <= framebits) re.bitLogp(0, 3);

    let alpha = [29440, 26112, 21248, 16384][lm] / 32768;
    let beta = 1 - [30147, 22282, 12124, 6554][lm] / 32768;
    let model = 0;
    const canModel = re.tell() + 3 <= framebits;
    if (canModel) {
      const score = (a, b, m) => {
        let prev = 0;
        let err = 0;
        for (let bi = 0; bi < endBand; bi++) {
          const pred = Math.max(-9, this.energy[bi]) * a + prev;
          const value = clamp(Math.round(target[bi] - pred), -24, 24);
          const decoded = pred + value;
          err += (decoded - target[bi]) ** 2;
          const k = Math.min(bi, 20) << 1;
          const fs = EPROB[lm][m][k] << 7;
          err += 0.02 * Math.abs(value) * (fs / 32768);
          prev += b * value;
        }
        return err;
      };
      const intraAlpha = 0;
      const intraBeta = 1 - 4915 / 32768;
      if (this.firstFrame || score(intraAlpha, intraBeta, 1) < score(alpha, beta, 0)) {
        model = 1;
        alpha = intraAlpha;
        beta = intraBeta;
      }
      re.bitLogp(model, 3);
    }

    let prev = 0;
    for (let bi = 0; bi < 21; bi++) {
      if (bi >= endBand) {
        this.energy[bi] = 0;
        continue;
      }
      const pred = Math.max(-9, this.energy[bi]) * alpha + prev;
      let value = clamp(Math.round(target[bi] - pred), -24, 24);
      const available = framebits - re.tell();
      if (available >= 15) {
        const k = Math.min(bi, 20) << 1;
        re.laplace(value, EPROB[lm][model][k] << 7, EPROB[lm][model][k + 1] << 6);
      } else if (available >= 2) {
        value = clamp(value, -1, 1);
        re.icdf(value === 0 ? 0 : value < 0 ? 1 : 2, [2, 1, 0], 2);
      } else if (available >= 1) {
        value = value < 0 ? -1 : 0;
        re.bitLogp(value < 0 ? 1 : 0, 1);
      } else {
        value = -1;
      }
      this.energy[bi] = Math.max(-9, this.energy[bi]) * alpha + prev + value;
      prev += beta * value;
    }

    const tfRes = new Int32Array(21);
    {
      let diff = 0;
      let tfChanged = 0;
      let bits = transient ? 2 : 4;
      consumed = re.tell();
      const tfSelectBit = lm !== 0 && consumed + bits + 1 <= framebits ? 1 : 0;
      for (let bi = 0; bi < endBand; bi++) {
        if (consumed + bits + tfSelectBit <= framebits) {
          re.bitLogp(0, bits);
          consumed = re.tell();
        }
        tfRes[bi] = diff;
        bits = transient ? 4 : 5;
      }
      const tr = transient ? 1 : 0;
      if (tfSelectBit !== 0 && TF[lm][tr * 4 + tfChanged] !== TF[lm][tr * 4 + 2 + tfChanged]) {
        re.bitLogp(0, 1);
      }
      for (let bi = 0; bi < endBand; bi++) {
        tfRes[bi] = TF[lm][tr * 4 + tfRes[bi]];
      }
    }

    const spread = 2;
    const pulses = new Int32Array(21);
    const fineBits = new Int32Array(21);
    const finePriority = new Int32Array(21);
    let codedBands = endBand;
    let balance = 0;
    const anticollapseNeeded = 0;
    if (re.tell() + 4 <= framebits) re.icdf(spread, [25, 23, 2, 0], 5);
    const cap = new Int32Array(21);
    for (let bi = 0; bi < 21; bi++) {
      const width = EBANDS[bi + 1] - EBANDS[bi];
      cap[bi] =
        ((CACHE_CAPS[21 * (2 * lm + channels - 1) + bi] + 64) * channels * width * (1 << lm)) >>
        2;
    }
    const boost = new Int32Array(21);
    let totalbits = framebits << 3;
    let consumedFrac = re.tellFrac();
    let dynalloc = 6;
    for (let bi = 0; bi < endBand; bi++) {
      const bandDynalloc = dynalloc;
      if (consumedFrac + (bandDynalloc << 3) < framebits << 3 && boost[bi] < cap[bi]) {
        re.bitLogp(0, bandDynalloc);
        consumedFrac = re.tellFrac();
      }
    }
    let alloctrim = 5;
    if (consumedFrac + 48 <= totalbits) {
      re.icdf(alloctrim, [126, 124, 119, 109, 87, 41, 19, 9, 4, 2, 0], 7);
    }
    totalbits = (framebits << 3) - re.tellFrac() - 1;
    let skipBit = 0;
    if (totalbits >= 8) skipBit = 8;
    totalbits -= skipBit;
    const threshold = new Int32Array(21);
    const trimOffset = new Int32Array(21);
    for (let bi = 0; bi < endBand; bi++) {
      const trim = alloctrim - 5 - lm;
      const width = EBANDS[bi + 1] - EBANDS[bi];
      const band = width * (endBand - bi - 1);
      const duration = lm + 3;
      const scale = duration + channels - 1;
      threshold[bi] = Math.max((3 * width << duration) >> 4, channels << 3);
      trimOffset[bi] = (trim * (band << scale)) >> 6;
      if ((width << lm) === 1) trimOffset[bi] -= channels << 3;
    }
    let low = 1;
    let high = 10;
    while (low <= high) {
      const center = (low + high) >> 1;
      let done = false;
      let total = 0;
      for (let ii = endBand - 1; ii >= 0; ii--) {
        const width = EBANDS[ii + 1] - EBANDS[ii];
        let bandbits = (width * ALLOC[center][ii] << (channels - 1) << lm) >> 2;
        if (bandbits !== 0) bandbits = Math.max(0, bandbits + trimOffset[ii]);
        bandbits += boost[ii];
        if (bandbits >= threshold[ii] || done) {
          done = true;
          total += Math.min(bandbits, cap[ii]);
        } else if (bandbits >= channels << 3) total += channels << 3;
      }
      if (total > totalbits) high = center - 1;
      else low = center + 1;
    }
    high = low;
    low -= 1;
    const bits1 = new Int32Array(21);
    const bits2 = new Int32Array(21);
    let skipStart = 0;
    for (let bi = 0; bi < endBand; bi++) {
      const width = EBANDS[bi + 1] - EBANDS[bi];
      bits1[bi] = (width * ALLOC[low][bi] << (channels - 1) << lm) >> 2;
      bits2[bi] =
        high >= 11 ? cap[bi] : (width * ALLOC[high][bi] << (channels - 1) << lm) >> 2;
      if (bits1[bi] !== 0) bits1[bi] = Math.max(0, bits1[bi] + trimOffset[bi]);
      if (bits2[bi] !== 0) bits2[bi] = Math.max(0, bits2[bi] + trimOffset[bi]);
      if (low !== 0) bits1[bi] += boost[bi];
      bits2[bi] += boost[bi];
      if (boost[bi] !== 0) skipStart = bi;
      bits2[bi] = Math.max(0, bits2[bi] - bits1[bi]);
    }
    low = 0;
    high = 64;
    for (let iter = 0; iter < 6; iter++) {
      const center = (low + high) >> 1;
      let done = false;
      let total = 0;
      for (let ii = endBand - 1; ii >= 0; ii--) {
        const bandbits = bits1[ii] + ((center * bits2[ii]) >> 6);
        if (bandbits >= threshold[ii] || done) {
          done = true;
          total += Math.min(bandbits, cap[ii]);
        } else if (bandbits >= channels << 3) total += channels << 3;
      }
      if (total > totalbits) high = center;
      else low = center;
    }
    let doneAlloc = false;
    let total = 0;
    for (let ii = endBand - 1; ii >= 0; ii--) {
      let bandbits = bits1[ii] + ((low * bits2[ii]) >> 6);
      if (bandbits >= threshold[ii] || doneAlloc) {
        doneAlloc = true;
      } else {
        bandbits = bandbits >= channels << 3 ? channels << 3 : 0;
      }
      bandbits = Math.min(bandbits, cap[ii]);
      pulses[ii] = bandbits;
      total += bandbits;
    }
    codedBands = endBand;
    for (;;) {
      const j = codedBands - 1;
      if (j === skipStart) {
        totalbits += skipBit;
        break;
      }
      let remaining = totalbits - total;
      const span = EBANDS[j + 1] - EBANDS[0];
      const per = truncDiv(remaining, span);
      remaining -= per * span;
      let allocation =
        pulses[j] + per * (EBANDS[j + 1] - EBANDS[j]) + Math.max(0, remaining - EBANDS[j]);
      if (allocation >= Math.max(threshold[j], (channels + 1) << 3)) {
        re.bitLogp(1, 1);
        break;
      }
      total -= pulses[j];
      pulses[j] = allocation >= channels << 3 ? channels << 3 : 0;
      total += pulses[j];
      codedBands -= 1;
    }
    let remainingAlloc = totalbits - total;
    const span2 = EBANDS[codedBands] - EBANDS[0];
    const per2 = truncDiv(remainingAlloc, span2);
    remainingAlloc -= per2 * span2;
    for (let bi = 0; bi < codedBands; bi++) {
      const width = EBANDS[bi + 1] - EBANDS[bi];
      const add = Math.min(remainingAlloc, width);
      pulses[bi] += add + per2 * width;
      remainingAlloc -= add;
    }
    let extrabits = 0;
    for (let bi = 0; bi < codedBands; bi++) {
      const n = (EBANDS[bi + 1] - EBANDS[bi]) << lm;
      const prevExtra = extrabits;
      pulses[bi] += extrabits;
      if (n > 1) {
        extrabits = Math.max(0, pulses[bi] - cap[bi]);
        pulses[bi] -= extrabits;
        const dof = n * channels;
        const temp = dof * (LOGN[bi] + (lm << 3));
        let offset = (temp >> 1) - dof * 21;
        if (n === 2) offset += dof << 1;
        if (pulses[bi] + offset < 2 * (dof << 3)) offset += temp >> 2;
        else if (pulses[bi] + offset < 3 * (dof << 3)) offset += temp >> 3;
        let fb = truncDiv(pulses[bi] + offset + (dof << 2), dof << 3);
        let maxBits = Math.min(pulses[bi] >> 3 >> (channels - 1), 8);
        maxBits = Math.max(maxBits, 0);
        fb = clamp(fb, 0, maxBits);
        fineBits[bi] = fb;
        finePriority[bi] = fb * (dof << 3) >= pulses[bi] + offset ? 1 : 0;
        pulses[bi] -= fb << (channels - 1) << 3;
      } else {
        extrabits = Math.max(0, pulses[bi] - (channels << 3));
        pulses[bi] -= extrabits;
        fineBits[bi] = 0;
        finePriority[bi] = 1;
      }
      if (extrabits > 0) {
        const fineextra = Math.min(extrabits >> (channels + 2), 8 - fineBits[bi]);
        fineBits[bi] += fineextra;
        const extraBits = fineextra << (channels + 2);
        finePriority[bi] = extraBits >= extrabits - prevExtra ? 1 : 0;
        extrabits -= extraBits;
      }
    }
    balance = extrabits;
    for (let bi = codedBands; bi < endBand; bi++) {
      fineBits[bi] = pulses[bi] >> (channels - 1) >> 3;
      pulses[bi] = 0;
      finePriority[bi] = fineBits[bi] < 1 ? 1 : 0;
    }
    for (let bi = 0; bi < endBand; bi++) {
      if (fineBits[bi] === 0) continue;
      const residual = target[bi] - this.energy[bi];
      const q2 = clamp(Math.floor((residual + 0.5) * (1 << fineBits[bi])), 0, (1 << fineBits[bi]) - 1);
      re.bits(q2, fineBits[bi]);
      const offset = ((q2 + 0.5) * (1 << (14 - fineBits[bi]))) / 16384 - 0.5;
      this.energy[bi] += offset;
    }

    const shape = new Float32Array(960);
    for (let bi = 0; bi < endBand; bi++) {
      const xo = EBANDS[bi] * mm;
      const n = (EBANDS[bi + 1] - EBANDS[bi]) * mm;
      if (bandNorm[bi] > 0) {
        for (let j = 0; j < n; j++) shape[xo + j] = coeffs[xo + j] / bandNorm[bi];
      }
    }
    const norm = new Float32Array(800);
    const collapse = new Uint32Array(42);
    const bb = 1;
    const ctx = new BandEncoder(re, { spread, seed: this.seed });
    let lowbandOffset = 0;
    let updateLowband = true;
    for (let bi = 0; bi < endBand; bi++) {
      ctx.band = bi;
      ctx.tf = tfRes[bi];
      const xo = mm * EBANDS[bi];
      const n = mm * EBANDS[bi + 1] - xo;
      const tell = re.tellFrac();
      if (bi !== 0) balance -= tell;
      const remainingBits = (framebits << 3) - anticollapseNeeded - tell - 1;
      ctx.remaining = remainingBits;
      let b = 0;
      if (bi < codedBands) {
        const currBalance = truncDiv(balance, Math.min(3, codedBands - bi));
        b = Math.max(0, Math.min(16383, Math.min(remainingBits + 1, pulses[bi] + currBalance)));
      }
      if ((mm * EBANDS[bi] >= n || bi === 1) && (updateLowband || lowbandOffset === 0)) {
        lowbandOffset = bi;
      }
      let effective = null;
      let xCm = (1 << bb) - 1;
      let yCm = xCm;
      if (lowbandOffset !== 0 && (spread !== 3 || bb > 1 || tfRes[bi] < 0)) {
        const eff = Math.max(0, mm * EBANDS[lowbandOffset] - n);
        effective = eff;
        let foldStart = lowbandOffset;
        for (;;) {
          foldStart -= 1;
          if (mm * EBANDS[foldStart] <= eff) break;
        }
        let foldEnd = lowbandOffset - 1;
        for (;;) {
          foldEnd += 1;
          if (!(foldEnd < bi && mm * EBANDS[foldEnd] < eff + n)) break;
        }
        xCm = 0;
        yCm = 0;
        for (let fi = foldStart; fi < foldEnd; fi++) {
          xCm |= collapse[fi * channels];
          yCm |= collapse[fi * channels + channels - 1];
        }
      }
      const last = bi === endBand - 1;
      const lb = effective !== null ? norm.subarray(effective, effective + n) : null;
      const lo = last ? null : norm.subarray(xo, xo + n);
      xCm = ctx.quantBand(shape.subarray(xo, xo + n), b, bb, lb, lm, lo, 1, xCm | yCm);
      yCm = xCm;
      collapse[bi * channels] = xCm;
      collapse[bi * channels + channels - 1] = yCm;
      balance += pulses[bi] + tell;
      updateLowband = b > n << 3;
    }
    this.seed = re.rng;

    let bitsLeft = framebits - re.tell();
    for (let priority = 0; priority < 2; priority++) {
      for (let bi = 0; bi < endBand && bitsLeft >= channels; bi++) {
        if (finePriority[bi] !== priority || fineBits[bi] >= 8) continue;
        const residual = target[bi] - this.energy[bi];
        const q2 = residual >= 0 ? 1 : 0;
        re.bits(q2, 1);
        const offset = ((q2 - 0.5) * (1 << (13 - fineBits[bi]))) / 16384;
        this.energy[bi] += offset;
        bitsLeft -= 1;
      }
    }

    this.energy.copyWithin(21, 0, 21);
    this.prev2.set(this.prev1);
    this.prev1.set(this.energy);
    this.prev1.copyWithin(21, 0, 21);
    this.prev2.copyWithin(21, 0, 21);
    this.firstFrame = false;
    const body = re.done();
    if (re.error) {
      throw new Error(
        `CELT frame does not fit in the target packet size (tell=${re.tell()} framebits=${framebits} shift=${re.shift} endBytes=${re.endBytes.length} size=${re.size})`,
      );
    }
    return body;
  }
}

export const _internals = {
  RangeEncoder,
  encodePulsesIndex,
  pulseCounts,
  quantizePulses,
  expRotation,
  inverseExpRotation,
};
