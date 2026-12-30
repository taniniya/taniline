// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import { parseOpusPacket } from "./packet.mjs";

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

class RangeDecoder {
  constructor(data) {
    this.data = data;
    this.offs = 0;
    this.endOffs = 0;
    this.endWindow = 0;
    this.nendBits = 0;
    this.rng = 128;
    this.val = 0;
    this.rem = 0;
    this.ext = 0;
    this.nbitsTotal = 9;
    this.rem = this.readFront();
    this.val = 127 - (this.rem >> 1);
    this.normalize();
  }

  readFront() {
    return this.offs < this.data.length ? this.data[this.offs++] : 0;
  }

  readEnd() {
    return this.endOffs < this.data.length
      ? this.data[this.data.length - 1 - this.endOffs++]
      : 0;
  }

  normalize() {
    while (this.rng <= 1 << 23) {
      this.nbitsTotal += 8;
      this.rng = (this.rng << 8) >>> 0;
      let sym = this.rem;
      this.rem = this.readFront();
      sym = ((sym << 8) | this.rem) >> 1;
      this.val = ((this.val << 8) + (255 & ~sym)) & 0x7fffffff;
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

  decode(ft) {
    this.ext = Math.floor(this.rng / ft);
    const t = Math.floor(this.val / this.ext);
    return ft - Math.min(t + 1, ft);
  }

  update(fl, fh, ft) {
    const s = this.ext * (ft - fh);
    this.val = (this.val - s) >>> 0;
    this.rng = (fl > 0 ? this.ext * (fh - fl) : this.rng - s) >>> 0;
    this.normalize();
  }

  bitLogp(logp) {
    const r = this.rng >>> logp;
    let bit = false;
    if (this.val < r) {
      bit = true;
      this.rng = r;
    } else {
      this.val -= r;
      this.rng -= r;
    }
    this.normalize();
    return bit;
  }

  icdf(table, ftb) {
    let ss = this.rng;
    const d = this.val;
    const r = ss >>> ftb;
    let ret = 0;
    for (;;) {
      const t = ss;
      ss = (r * table[ret]) >>> 0;
      if (!(d < ss)) {
        this.val = (d - ss) >>> 0;
        this.rng = (t - ss) >>> 0;
        break;
      }
      ret += 1;
    }
    this.normalize();
    return ret;
  }

  bits(n) {
    if (n === 0) return 0;
    while (this.nendBits < n) {
      this.endWindow = (this.endWindow | (this.readEnd() << this.nendBits)) >>> 0;
      this.nendBits += 8;
    }
    const ret = this.endWindow & ((1 << n) - 1);
    this.endWindow >>>= n;
    this.nendBits -= n;
    this.nbitsTotal += n;
    return ret;
  }

  uint(ftIn) {
    if (ftIn <= 1) return 0;
    let ft = ftIn - 1;
    let ftb = ilog(ft);
    if (ftb > 8) {
      ftb -= 8;
      const ft2 = (ft >>> ftb) + 1;
      const ss = this.decode(ft2);
      this.update(ss, ss + 1, ft2);
      const t = ss * 2 ** ftb + this.bits(ftb);
      return Math.min(t, ft);
    }
    ft += 1;
    const ss = this.decode(ft);
    this.update(ss, ss + 1, ft);
    return ss;
  }

  laplace(fsIn, decay) {
    const fm = this.decode(32768);
    let fs = fsIn;
    let fl = 0;
    let val = 0;
    if (fm >= fs) {
      val = 1;
      fl = fs;
      fs = truncDiv((32768 - 32 - fl) * (16384 - decay), 32768) + 1;
      while (fs > 1 && fm >= fl + 2 * fs) {
        fs *= 2;
        fl += fs;
        fs = truncDiv((fs - 2) * decay, 32768) + 1;
        val += 1;
      }
      if (fs <= 1) {
        const di = truncDiv(fm - fl, 2);
        val += di;
        fl += 2 * di;
      }
      if (fm < fl + fs) val = -val;
      else fl += fs;
    }
    this.update(fl, Math.min(fl + fs, 32768), 32768);
    return val;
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

function isqrt(v) {
  let r = Math.floor(Math.sqrt(v));
  while (r * r > v) r -= 1;
  while ((r + 1) * (r + 1) <= v) r += 1;
  return r;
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

function haar1(x, n0In, stride) {
  const n0 = n0In >> 1;
  const s = 0.7071067811865476;
  for (let i = 0; i < stride; i++) {
    for (let j = 0; j < n0; j++) {
      const a = x[stride * 2 * j + i] * s;
      const b = x[stride * (2 * j + 1) + i] * s;
      x[stride * 2 * j + i] = a + b;
      x[stride * (2 * j + 1) + i] = a - b;
    }
  }
}

const ORDERY = [
  1, 0, 3, 0, 2, 1, 7, 0, 4, 3, 6, 1, 5, 2, 15, 0, 8, 7, 12, 3, 11, 4, 14, 1, 9,
  6, 13, 2, 10, 5,
];
const ordery = (stride, i) => ORDERY[stride - 2 + i];

function deinterleave(x, n0, stride, hadamard, tmp) {
  const n = n0 * stride;
  for (let i = 0; i < stride; i++) {
    const dst = hadamard ? ordery(stride, i) : i;
    for (let j = 0; j < n0; j++) tmp[dst * n0 + j] = x[j * stride + i];
  }
  x.set(tmp.subarray(0, n));
}

function interleave(x, n0, stride, hadamard, tmp) {
  const n = n0 * stride;
  for (let i = 0; i < stride; i++) {
    const src = hadamard ? ordery(stride, i) : i;
    for (let j = 0; j < n0; j++) tmp[j * stride + i] = x[src * n0 + j];
  }
  x.set(tmp.subarray(0, n));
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
  const factors = [15, 10, 5];
  if (2 * k >= x.length || spread === 0) return;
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
  const sub = x.length / stride;
  for (let i = 0; i < stride; i++) {
    const xs = x.subarray(i * sub, (i + 1) * sub);
    if (stride2 !== 0) expRotation1(xs, stride2, ss, cc);
    expRotation1(xs, 1, cc, ss);
  }
}

class BandDecoder {
  constructor(rd, { intensity, spread, seed }) {
    this.rd = rd;
    this.band = 0;
    this.intensity = intensity;
    this.spread = spread;
    this.tf = 0;
    this.remaining = 0;
    this.seed = seed >>> 0;
  }

  nextSeed() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed;
  }

  decodePulses(y, kIn) {
    const n = y.length;
    const u = new Uint32Array(130);
    let prev = new Uint32Array(130);
    prev[0] = 1;
    for (let nn = 1; nn <= n; nn++) {
      u[0] = 0;
      for (let kk = 1; kk <= kIn + 1; kk++) {
        u[kk] = (prev[kk] + u[kk - 1] + prev[kk - 1]) >>> 0;
      }
      prev.set(u);
    }
    const total = (u[kIn] + u[kIn + 1]) >>> 0;
    let idx = total >= 2 ? this.rd.uint(total) : 0;
    let k = kIn;
    let ryy = 0;
    for (let j = 0; j < n; j++) {
      let pp = u[k + 1];
      const neg = idx >= pp;
      if (neg) idx -= pp;
      let yj = k;
      pp = u[k];
      while (pp > idx) {
        k -= 1;
        pp = u[k];
      }
      idx -= pp;
      yj -= k;
      y[j] = neg ? -yj : yj;
      ryy += yj * yj;
      const len = k + 2;
      let ui0 = 0;
      for (let jj = 1; jj < len; jj++) {
        const ui1 = (u[jj] - u[jj - 1] - ui0) >>> 0;
        u[jj - 1] = ui0;
        ui0 = ui1;
      }
      u[len - 1] = ui0;
    }
    return ryy;
  }

  computeTheta(n, bb, b0, lm, stereo, bRef, fillRef) {
    const pulseCap = LOGN[this.band] + lm * 8;
    const offset = (pulseCap >> 1) - (stereo && n === 2 ? 16 : 4);
    let qn = computeQn(n, bRef.value, offset, pulseCap, stereo);
    if (stereo && this.band >= this.intensity) qn = 1;
    const tell = this.rd.tellFrac();
    let itheta = 0;
    let inv = false;
    if (qn !== 1) {
      let raw = 0;
      if (stereo && n > 2) {
        const p0 = 3;
        const x0 = truncDiv(qn, 2);
        const ft = p0 * (x0 + 1) + x0;
        const fs = this.rd.decode(ft);
        const xv = fs < (x0 + 1) * p0 ? Math.floor(fs / p0) : x0 + 1 + (fs - (x0 + 1) * p0);
        const fl = xv <= x0 ? p0 * xv : xv - 1 - x0 + (x0 + 1) * p0;
        const fh = xv <= x0 ? p0 * (xv + 1) : xv - x0 + (x0 + 1) * p0;
        this.rd.update(fl, fh, ft);
        raw = xv;
      } else if (b0 > 1 || stereo) {
        raw = this.rd.uint(qn + 1);
      } else {
        const half = qn >> 1;
        const ft = (half + 1) * (half + 1);
        const fm = this.rd.decode(ft);
        let fl;
        let fs;
        if (fm < (half * (half + 1)) >> 1) {
          const it = (isqrt(8 * fm + 1) - 1) >> 1;
          fs = it + 1;
          fl = (it * (it + 1)) >> 1;
          raw = it;
        } else {
          const q = qn;
          const it = (2 * (q + 1) - isqrt(8 * (ft - fm - 1) + 1)) >> 1;
          fs = q + 1 - it;
          fl = ft - (((q + 1 - it) * (q + 2 - it)) >> 1);
          raw = it;
        }
        this.rd.update(fl, fl + fs, ft);
      }
      itheta = Math.floor((raw * 16384) / qn);
    } else if (stereo) {
      if (bRef.value > 16 && this.remaining > 16) inv = this.rd.bitLogp(2);
    }
    const qalloc = this.rd.tellFrac() - tell;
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
    return { inv, imid, iside, delta, itheta, qalloc };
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
      const sp = this.computeTheta(n, bb, b0, lm, false, bRef, fillRef);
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
      const iy = new Int32Array(x.length);
      const ryy = this.decodePulses(iy, k);
      const g = gain / Math.sqrt(ryy);
      for (let i = 0; i < x.length; i++) x[i] = g * iy[i];
      expRotation(x, bb, k, this.spread);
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

  quantBandN1(x, y, lowbandOut) {
    let sign = 0;
    if (this.remaining >= 8) {
      sign = this.rd.bits(1);
      this.remaining -= 8;
    }
    x[0] = sign ? -1 : 1;
    if (y) {
      sign = 0;
      if (this.remaining >= 8) {
        sign = this.rd.bits(1);
        this.remaining -= 8;
      }
      y[0] = sign ? -1 : 1;
    }
    if (lowbandOut) lowbandOut[0] = x[0];
    return 1;
  }

  quantBand(x, b, bbIn, lowband, lm, lowbandOut, gain, fillIn) {
    const n0 = x.length;
    let bb = bbIn;
    let nB = n0 / bb;
    const longBlocks = bb === 1;
    let tfChange = this.tf;
    if (n0 === 1) return this.quantBandN1(x, null, lowbandOut);
    const lb = lowband ? Float32Array.from(lowband.subarray(0, n0)) : null;
    let recombine = tfChange > 0 ? tfChange : 0;
    let fill = fillIn;
    const bitInterleave = [0, 1, 1, 1, 2, 3, 3, 3, 2, 3, 3, 3, 2, 3, 3, 3];
    for (let k = 0; k < recombine; k++) {
      if (lb) haar1(lb, n0 >> k, 1 << k);
      fill = bitInterleave[fill & 0xf] | (bitInterleave[(fill >> 4) & 0xf] << 2);
    }
    bb >>= recombine;
    nB <<= recombine;
    let timeDivide = 0;
    while ((nB & 1) === 0 && tfChange < 0) {
      if (lb) haar1(lb, nB, bb);
      fill |= fill << bb;
      bb <<= 1;
      nB >>= 1;
      timeDivide += 1;
      tfChange += 1;
    }
    const b0 = bb;
    const nB0 = nB;
    const tmp = new Float32Array(176);
    if (b0 > 1 && lb) {
      deinterleave(lb, nB >> recombine, b0 << recombine, longBlocks, tmp);
    }
    let cm = this.quantPartition(x, b, bb, lb, lm, gain, fill);
    if (b0 > 1) interleave(x, nB >> recombine, b0 << recombine, longBlocks, tmp);
    nB = nB0;
    bb = b0;
    for (let td = 0; td < timeDivide; td++) {
      bb >>= 1;
      nB <<= 1;
      cm |= cm >> bb;
      haar1(x, nB, bb);
    }
    const bitDeinterleave = [
      0x00, 0x03, 0x0c, 0x0f, 0x30, 0x33, 0x3c, 0x3f, 0xc0, 0xc3, 0xcc, 0xcf, 0xf0,
      0xf3, 0xfc, 0xff,
    ];
    for (let k = 0; k < recombine; k++) {
      cm = bitDeinterleave[cm & 0xf];
      haar1(x, n0 >> k, 1 << k);
    }
    bb <<= recombine;
    if (lowbandOut) {
      const s = Math.sqrt(n0);
      for (let i = 0; i < n0; i++) lowbandOut[i] = s * x[i];
    }
    return cm & ((1 << bb) - 1);
  }

  quantBandStereo(x, y, bIn, bb, lowband, lm, lowbandOut, fillIn) {
    const n = x.length;
    let b = bIn;
    let fill = fillIn;
    if (n === 1) return this.quantBandN1(x, y, lowbandOut);
    const bRef = { value: b };
    const fillRef = { value: fill };
    const sp = this.computeTheta(n, bb, bb, lm, true, bRef, fillRef);
    b = bRef.value;
    fill = fillRef.value;
    const mid = sp.imid / 32768;
    const side = sp.iside / 32768;
    let cm = 0;
    if (n === 2) {
      let sbits = 0;
      if (sp.itheta !== 0 && sp.itheta !== 16384) sbits = 8;
      const mbits = b - sbits;
      const cc = sp.itheta > 8192;
      this.remaining -= sp.qalloc + sbits;
      let signv = 0;
      if (sbits !== 0) signv = this.rd.bits(1);
      const sign = 1 - 2 * signv;
      if (cc) {
        cm = this.quantBand(y, mbits, bb, lowband, lm, lowbandOut, 1, fillIn);
        x[0] = -sign * y[1];
        x[1] = sign * y[0];
      } else {
        cm = this.quantBand(x, mbits, bb, lowband, lm, lowbandOut, 1, fillIn);
        y[0] = -sign * x[1];
        y[1] = sign * x[0];
      }
      x[0] *= mid;
      x[1] *= mid;
      y[0] *= side;
      y[1] *= side;
      const t0 = x[0];
      x[0] = t0 - y[0];
      y[0] += t0;
      const t1 = x[1];
      x[1] = t1 - y[1];
      y[1] += t1;
    } else {
      let mbits = Math.max(0, Math.min(b, truncDiv(b - sp.delta, 2)));
      let sbits = b - mbits;
      this.remaining -= sp.qalloc;
      let rebalance = this.remaining;
      if (mbits >= sbits) {
        cm = this.quantBand(x, mbits, bb, lowband, lm, lowbandOut, 1, fill);
        rebalance = mbits - (rebalance - this.remaining);
        if (rebalance > 24 && sp.itheta !== 0) sbits += rebalance - 24;
        cm |= this.quantBand(y, sbits, bb, null, lm, null, side, fill >> bb);
      } else {
        cm = this.quantBand(y, sbits, bb, null, lm, null, side, fill >> bb);
        rebalance = sbits - (rebalance - this.remaining);
        if (rebalance > 24 && sp.itheta !== 16384) mbits += rebalance - 24;
        cm |= this.quantBand(x, mbits, bb, lowband, lm, lowbandOut, 1, fill);
      }
      let xp = 0;
      let sideE = 0;
      for (let i = 0; i < n; i++) {
        xp += x[i] * y[i];
        sideE += y[i] * y[i];
      }
      xp *= mid;
      const el = mid * mid + sideE - 2 * xp;
      const er = mid * mid + sideE + 2 * xp;
      if (er < 6e-4 || el < 6e-4) {
        y.set(x);
      } else {
        const lgain = 1 / Math.sqrt(el);
        const rgain = 1 / Math.sqrt(er);
        for (let i = 0; i < n; i++) {
          const l = mid * x[i];
          const r = y[i];
          x[i] = lgain * (l - r);
          y[i] = rgain * (l + r);
        }
      }
    }
    if (sp.inv) {
      for (let i = 0; i < n; i++) y[i] = -y[i];
    }
    return cm;
  }
}

const imdctTables = new Map();
function imdctCosTable(n) {
  let table = imdctTables.get(n);
  if (!table) {
    table = new Float64Array(8 * n);
    for (let i = 0; i < 8 * n; i++) table[i] = Math.cos((Math.PI * i) / (4 * n));
    imdctTables.set(n, table);
  }
  return table;
}

export class UnsupportedOpusModeError extends Error {
  constructor(config, mode) {
    super(`Opus ${mode} mode (config ${config}) is not supported by the CELT decoder`);
    this.name = "UnsupportedOpusModeError";
    this.code = "OPUS_MODE_UNSUPPORTED";
    this.config = config;
    this.mode = mode;
  }
}

export class CeltDecoder {
  constructor({ channels = 1 } = {}) {
    if (channels !== 1 && channels !== 2) {
      throw new RangeError("channels must be 1 or 2");
    }
    this.channels = channels;
    this.sampleRate = 48000;
    this.reset();
  }

  reset() {
    this.energy = new Float32Array(42);
    this.prev1 = new Float32Array(42);
    this.prev2 = new Float32Array(42);
    this.tail = [new Float32Array(120), new Float32Array(120)];
    this.hist = [new Float32Array(1024), new Float32Array(1024)];
    this.deemph = [0, 0];
    this.pfPeriod = 15;
    this.pfGains = [0, 0, 0];
    this.pfTransStart = [0, 0, 0, 0];
    this.pfTransOldPeriod = [15, 15, 15, 15];
    this.pfTransNewPeriod = [15, 15, 15, 15];
    this.pfTransOldGains = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    this.pfTransNewGains = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    this.pfTransCount = 0;
    this.pfPos = 0;
    this.seed = 0;
    this.lastFrameSize = 960;
    this.lastChannels = this.channels;
    this.plcCount = 0;
  }

  decode(packet) {
    if (packet === null || packet === undefined) return this.decodePlc();
    const parsed = parseOpusPacket(packet);
    if (parsed.config < 16) {
      throw new UnsupportedOpusModeError(parsed.config, parsed.mode);
    }
    const lm = parsed.config & 3;
    const endBand = parsed.celtEndBand;
    const frameSize = 120 << lm;
    const out = new Float32Array(frameSize * parsed.frameCount * this.channels);
    let write = 0;
    for (const frame of parsed.frames) {
      const decoded = this.decodeFrame(frame, parsed.channels, lm, endBand);
      for (let i = 0; i < frameSize; i++) {
        if (this.channels === 1) {
          out[write++] =
            parsed.channels === 2 ? (decoded[0][i] + decoded[1][i]) * 0.5 : decoded[0][i];
        } else {
          out[write++] = decoded[0][i];
          out[write++] = parsed.channels === 2 ? decoded[1][i] : decoded[0][i];
        }
      }
    }
    this.lastFrameSize = frameSize;
    this.lastChannels = parsed.channels;
    this.plcCount = 0;
    return out;
  }

  decodePlc() {
    const frameSize = this.lastFrameSize;
    const channels = this.lastChannels;
    const decay = Math.pow(0.85, this.plcCount + 1);
    const period = clamp(this.pfPeriod, 15, 1024);
    const planar = [new Float32Array(frameSize), new Float32Array(frameSize)];
    for (let ch = 0; ch < 2; ch++) {
      const hist = this.hist[ch];
      const gain = this.pfGains[0] + this.pfGains[1] + this.pfGains[2];
      const usePitch = gain > 0.01 && period < frameSize + 512;
      for (let i = 0; i < frameSize; i++) {
        let v;
        if (usePitch) {
          const src = i - period;
          v = src >= 0 ? planar[ch][src] : hist[1024 + src];
          const fade = i < 120 ? 0.5 + 0.5 * (WINDOW[i] / 32768) : 1;
          v *= decay * fade + (1 - fade) * decay;
        } else {
          v = hist[1024 - frameSize + i] * decay;
        }
        planar[ch][i] = v;
      }
      if (frameSize < 1024) {
        hist.copyWithin(0, frameSize);
        hist.set(planar[ch], 1024 - frameSize);
      }
      for (let bi = 0; bi < 21; bi++) {
        const idx = ch * 21 + bi;
        this.energy[idx] = Math.max(-28, this.energy[idx] - 1);
      }
    }
    this.prev2.set(this.prev1);
    this.prev1.set(this.energy);
    this.pfPos += frameSize;
    this.plcCount += 1;
    const out = new Float32Array(frameSize * this.channels);
    let write = 0;
    for (let i = 0; i < frameSize; i++) {
      if (this.channels === 1) {
        out[write++] = channels === 2 ? (planar[0][i] + planar[1][i]) * 0.5 : planar[0][i];
      } else {
        out[write++] = planar[0][i];
        out[write++] = channels === 2 ? planar[1][i] : planar[0][i];
      }
    }
    return out;
  }

  decodeFrame(frame, channels, lm, endBand) {
    const frameSize = 120 << lm;
    const framebits = frame.length * 8;
    const rd = new RangeDecoder(frame);
    let silence = false;
    let consumed = rd.tell();
    if (consumed >= framebits) silence = true;
    else if (consumed === 1) silence = rd.bitLogp(15);

    let pfPeriodNew = 15;
    let pfGainsNew = [0, 0, 0];
    if (!silence && consumed + 16 <= framebits) {
      if (rd.bitLogp(1)) {
        const octave = rd.uint(6);
        const period = (16 << octave) + rd.bits(4 + octave) - 1;
        const gain = 0.09375 * (rd.bits(3) + 1);
        const tapset = rd.tell() + 2 <= framebits ? rd.icdf([2, 1, 0], 2) : 0;
        const taps = [
          [0.306640625, 0.217041015625, 0.129638671875],
          [0.4638671875, 0.26806640625, 0],
          [0.7998046875, 0.10009765625, 0],
        ];
        pfPeriodNew = Math.max(period, 15);
        pfGainsNew = [
          gain * taps[tapset][0],
          gain * taps[tapset][1],
          gain * taps[tapset][2],
        ];
      }
      consumed = rd.tell();
    }
    {
      const slot = this.pfTransCount % 4;
      this.pfTransStart[slot] = this.pfPos + 120;
      this.pfTransOldPeriod[slot] = this.pfPeriod;
      this.pfTransOldGains[slot] = this.pfGains;
      this.pfTransNewPeriod[slot] = pfPeriodNew;
      this.pfTransNewGains[slot] = pfGainsNew;
      this.pfTransCount += 1;
      this.pfPeriod = pfPeriodNew;
      this.pfGains = pfGainsNew;
    }

    let transient = false;
    if (!silence && lm !== 0 && consumed + 3 <= framebits) transient = rd.bitLogp(3);
    const blocks = transient ? 1 << lm : 1;
    const blocksize = frameSize / blocks;
    let alpha = [29440, 26112, 21248, 16384][lm] / 32768;
    let beta = 1 - [30147, 22282, 12124, 6554][lm] / 32768;
    let model = 0;
    if (!silence && rd.tell() + 3 <= framebits && rd.bitLogp(3)) {
      alpha = 0;
      beta = 1 - 4915 / 32768;
      model = 1;
    }
    const prev = [0, 0];
    for (let bi = 0; bi < 21; bi++) {
      for (let ch = 0; ch < channels; ch++) {
        const idx = ch * 21 + bi;
        if (bi >= endBand) {
          this.energy[idx] = 0;
          continue;
        }
        let value = 0;
        if (!silence) {
          const available = framebits - rd.tell();
          if (available >= 15) {
            const k = Math.min(bi, 20) << 1;
            value = rd.laplace(EPROB[lm][model][k] << 7, EPROB[lm][model][k + 1] << 6);
          } else if (available >= 2) {
            const xv = rd.icdf([2, 1, 0], 2);
            value = (xv >> 1) ^ -(xv & 1);
          } else if (available >= 1) {
            value = rd.bitLogp(1) ? -1 : 0;
          } else value = -1;
        }
        this.energy[idx] = Math.max(-9, this.energy[idx]) * alpha + prev[ch] + value;
        prev[ch] += beta * value;
      }
    }

    const tfRes = new Int32Array(21);
    if (!silence) {
      let diff = 0;
      let tfChanged = 0;
      let bits = transient ? 2 : 4;
      consumed = rd.tell();
      const tfSelectBit = lm !== 0 && consumed + bits + 1 <= framebits ? 1 : 0;
      for (let bi = 0; bi < endBand; bi++) {
        if (consumed + bits + tfSelectBit <= framebits) {
          if (rd.bitLogp(bits)) diff ^= 1;
          consumed = rd.tell();
          tfChanged |= diff;
        }
        tfRes[bi] = diff;
        bits = transient ? 4 : 5;
      }
      let tfSelect = 0;
      const tr = transient ? 1 : 0;
      if (
        tfSelectBit !== 0 &&
        TF[lm][tr * 4 + tfChanged] !== TF[lm][tr * 4 + 2 + tfChanged]
      ) {
        if (rd.bitLogp(1)) tfSelect = 1;
      }
      for (let bi = 0; bi < endBand; bi++) {
        tfRes[bi] = TF[lm][tr * 4 + tfSelect * 2 + tfRes[bi]];
      }
    }

    let spread = 2;
    const pulses = new Int32Array(21);
    const fineBits = new Int32Array(21);
    const finePriority = new Int32Array(21);
    let codedBands = endBand;
    let intensity = 0;
    let dualStereo = false;
    let balance = 0;
    let anticollapseNeeded = 0;
    if (!silence) {
      if (rd.tell() + 4 <= framebits) spread = rd.icdf([25, 23, 2, 0], 5);
      const cap = new Int32Array(21);
      for (let bi = 0; bi < 21; bi++) {
        const width = EBANDS[bi + 1] - EBANDS[bi];
        cap[bi] =
          ((CACHE_CAPS[21 * (2 * lm + channels - 1) + bi] + 64) *
            channels *
            width *
            (1 << lm)) >>
          2;
      }
      const boost = new Int32Array(21);
      let totalbits = framebits << 3;
      let consumedFrac = rd.tellFrac();
      let dynalloc = 6;
      for (let bi = 0; bi < endBand; bi++) {
        const width = EBANDS[bi + 1] - EBANDS[bi];
        let quanta = width << lm << (channels - 1);
        quanta = Math.min(quanta << 3, Math.max(48, quanta));
        let bandDynalloc = dynalloc;
        while (consumedFrac + (bandDynalloc << 3) < framebits << 3 && boost[bi] < cap[bi]) {
          const add = rd.bitLogp(bandDynalloc);
          consumedFrac = rd.tellFrac();
          if (!add) break;
          boost[bi] += quanta;
          totalbits -= quanta;
          bandDynalloc = 1;
        }
        if (boost[bi] !== 0) dynalloc = Math.max(2, dynalloc - 1);
      }
      let alloctrim = 5;
      if (consumedFrac + 48 <= totalbits) {
        alloctrim = rd.icdf([126, 124, 119, 109, 87, 41, 19, 9, 4, 2, 0], 7);
      }
      totalbits = (framebits << 3) - rd.tellFrac() - 1;
      if (blocks > 1 && lm >= 2 && totalbits >= (lm + 2) << 3) anticollapseNeeded = 8;
      totalbits -= anticollapseNeeded;
      let skipBit = 0;
      if (totalbits >= 8) skipBit = 8;
      totalbits -= skipBit;
      let intensityBit = 0;
      let dualBit = 0;
      if (channels === 2) {
        intensityBit = LOG2FRAC[endBand];
        if (intensityBit <= totalbits) {
          totalbits -= intensityBit;
          if (totalbits >= 8) {
            dualBit = 8;
            totalbits -= 8;
          }
        } else intensityBit = 0;
      }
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
          let bandbits =
            (width * ALLOC[center][ii] << (channels - 1) << lm) >> 2;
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
          high >= 11
            ? cap[bi]
            : (width * ALLOC[high][bi] << (channels - 1) << lm) >> 2;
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
      let done = false;
      let total = 0;
      for (let ii = endBand - 1; ii >= 0; ii--) {
        let bandbits = bits1[ii] + ((low * bits2[ii]) >> 6);
        if (bandbits >= threshold[ii] || done) {
          done = true;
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
          pulses[j] +
          per * (EBANDS[j + 1] - EBANDS[j]) +
          Math.max(0, remaining - EBANDS[j]);
        if (allocation >= Math.max(threshold[j], (channels + 1) << 3)) {
          if (rd.bitLogp(1)) break;
          total += 8;
          allocation -= 8;
        }
        total -= pulses[j];
        if (intensityBit !== 0) {
          total -= intensityBit;
          intensityBit = LOG2FRAC[j];
          total += intensityBit;
        }
        pulses[j] = allocation >= channels << 3 ? channels << 3 : 0;
        total += pulses[j];
        codedBands -= 1;
      }
      if (intensityBit !== 0) intensity = rd.uint(codedBands + 1);
      if (intensity === 0) totalbits += dualBit;
      else if (dualBit !== 0) dualStereo = rd.bitLogp(1);
      let remaining = totalbits - total;
      const span2 = EBANDS[codedBands] - EBANDS[0];
      const per2 = truncDiv(remaining, span2);
      remaining -= per2 * span2;
      for (let bi = 0; bi < codedBands; bi++) {
        const width = EBANDS[bi + 1] - EBANDS[bi];
        const add = Math.min(remaining, width);
        pulses[bi] += add + per2 * width;
        remaining -= add;
      }
      let extrabits = 0;
      for (let bi = 0; bi < codedBands; bi++) {
        const n = (EBANDS[bi + 1] - EBANDS[bi]) << lm;
        const prevExtra = extrabits;
        pulses[bi] += extrabits;
        if (n > 1) {
          extrabits = Math.max(0, pulses[bi] - cap[bi]);
          pulses[bi] -= extrabits;
          const dof =
            n * channels +
            (channels === 2 && n > 2 && !dualStereo && bi < intensity ? 1 : 0);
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
        for (let ch = 0; ch < channels; ch++) {
          const q2 = rd.bits(fineBits[bi]);
          const offset =
            ((q2 + 0.5) * (1 << (14 - fineBits[bi]))) / 16384 - 0.5;
          this.energy[ch * 21 + bi] += offset;
        }
      }
    }

    let quantSeed = this.seed;
    const coeffs = [new Float32Array(960), new Float32Array(960)];
    const collapse = new Uint32Array(42);
    if (!silence) {
      const norm = new Float32Array(800);
      const norm2 = new Float32Array(800);
      const mm = 1 << lm;
      const bb = transient ? mm : 1;
      const ctx = new BandDecoder(rd, { intensity, spread, seed: this.seed });
      let lowbandOffset = 0;
      let updateLowband = true;
      let dual = dualStereo;
      for (let bi = 0; bi < endBand; bi++) {
        ctx.band = bi;
        ctx.tf = tfRes[bi];
        const xo = mm * EBANDS[bi];
        const n = mm * EBANDS[bi + 1] - xo;
        const tell = rd.tellFrac();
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
        if (bi === 1) {
          const n1 = mm * (EBANDS[1] - EBANDS[0]);
          const n2 = mm * (EBANDS[2] - EBANDS[1]);
          if (n2 > n1) {
            norm.copyWithin(n1, 2 * n1 - n2, n1);
            if (channels === 2) norm2.copyWithin(n1, 2 * n1 - n2, n1);
          }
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
        if (dual && bi === intensity) {
          dual = false;
          for (let j = 0; j < mm * EBANDS[bi]; j++) {
            norm[j] = 0.5 * (norm[j] + norm2[j]);
          }
        }
        const last = bi === endBand - 1;
        if (dual && channels === 2) {
          const lb = effective !== null ? norm.subarray(effective, effective + n) : null;
          const lo = last ? null : norm.subarray(xo, xo + n);
          xCm = ctx.quantBand(
            coeffs[0].subarray(xo, xo + n),
            truncDiv(b, 2),
            bb,
            lb,
            lm,
            lo,
            1,
            xCm,
          );
          const lb2 = effective !== null ? norm2.subarray(effective, effective + n) : null;
          const lo2 = last ? null : norm2.subarray(xo, xo + n);
          yCm = ctx.quantBand(
            coeffs[1].subarray(xo, xo + n),
            truncDiv(b, 2),
            bb,
            lb2,
            lm,
            lo2,
            1,
            yCm,
          );
        } else {
          const lb = effective !== null ? norm.subarray(effective, effective + n) : null;
          const lo = last ? null : norm.subarray(xo, xo + n);
          if (channels === 2) {
            xCm = ctx.quantBandStereo(
              coeffs[0].subarray(xo, xo + n),
              coeffs[1].subarray(xo, xo + n),
              b,
              bb,
              lb,
              lm,
              lo,
              xCm | yCm,
            );
          } else {
            xCm = ctx.quantBand(
              coeffs[0].subarray(xo, xo + n),
              b,
              bb,
              lb,
              lm,
              lo,
              1,
              xCm | yCm,
            );
          }
          yCm = xCm;
        }
        collapse[bi * channels] = xCm;
        collapse[bi * channels + channels - 1] = yCm;
        balance += pulses[bi] + tell;
        updateLowband = b > n << 3;
      }
      quantSeed = ctx.seed;
      this.seed = rd.rng;
    }

    let anticollapse = false;
    if (!silence && anticollapseNeeded !== 0) anticollapse = rd.bits(1) !== 0;
    if (!silence) {
      let bitsLeft = framebits - rd.tell();
      for (let priority = 0; priority < 2; priority++) {
        for (let bi = 0; bi < endBand && bitsLeft >= channels; bi++) {
          if (finePriority[bi] !== priority || fineBits[bi] >= 8) continue;
          for (let ch = 0; ch < channels; ch++) {
            const q2 = rd.bits(1);
            const offset = ((q2 - 0.5) * (1 << (13 - fineBits[bi]))) / 16384;
            this.energy[ch * 21 + bi] += offset;
            bitsLeft -= 1;
          }
        }
      }
    }
    if (anticollapse) {
      let acSeed = quantSeed >>> 0;
      for (let bi = 0; bi < endBand; bi++) {
        const n0 = EBANDS[bi + 1] - EBANDS[bi];
        const depth = truncDiv(1 + pulses[bi], n0 << lm);
        const thresh = 2 ** (-1 - 0.125 * depth);
        const sqrt1 = 1 / Math.sqrt(n0 << lm);
        for (let ch = 0; ch < channels; ch++) {
          let p1 = this.prev1[ch * 21 + bi];
          let p2 = this.prev2[ch * 21 + bi];
          if (channels === 1) {
            p1 = Math.max(p1, this.prev1[21 + bi]);
            p2 = Math.max(p2, this.prev2[21 + bi]);
          }
          const ediff = Math.max(0, this.energy[ch * 21 + bi] - Math.min(p1, p2));
          let r = 2 ** (1 - ediff);
          if (lm === 3) r *= 1.4142135623730951;
          r = Math.min(thresh, r) * sqrt1;
          const xo = EBANDS[bi] << lm;
          let renormNeeded = false;
          for (let k = 0; k < 1 << lm; k++) {
            if ((collapse[bi * channels + ch] & (1 << k)) === 0) {
              for (let j = 0; j < n0; j++) {
                acSeed = (Math.imul(acSeed, 1664525) + 1013904223) >>> 0;
                coeffs[ch][xo + (j << lm) + k] = acSeed & 0x8000 ? r : -r;
              }
              renormNeeded = true;
            }
          }
          if (renormNeeded) renorm(coeffs[ch].subarray(xo, xo + (n0 << lm)), 1);
        }
      }
    }
    if (silence) {
      this.energy.fill(-28);
      coeffs[0].fill(0);
      coeffs[1].fill(0);
    } else {
      for (let ch = 0; ch < channels; ch++) {
        for (let bi = 0; bi < endBand; bi++) {
          const xo = EBANDS[bi] << lm;
          const n = (EBANDS[bi + 1] - EBANDS[bi]) << lm;
          const g = 2 ** Math.min(32, this.energy[ch * 21 + bi] + EMEANS[bi]);
          for (let j = 0; j < n; j++) coeffs[ch][xo + j] *= g;
        }
      }
    }

    const out = [new Float32Array(960), new Float32Array(960)];
    for (let ch = 0; ch < 2; ch++) {
      const framebuf = new Float32Array(1080);
      framebuf.set(this.tail[ch], 0);
      if (ch < channels) {
        for (let blk = 0; blk < blocks; blk++) {
          const n = blocksize;
          const table = imdctCosTable(n);
          const period = 8 * n;
          const seg = new Float64Array(n + 120);
          const a0 = 2 * n - 119;
          for (let kk = 0; kk < n; kk++) {
            const xv = coeffs[ch][kk * blocks + blk];
            if (xv === 0) continue;
            const odd = 2 * kk + 1;
            let idx = (((a0 * odd) % period) + period) % period;
            const step = ((2 * odd) % period + period) % period;
            for (let nn = 0; nn < n + 120; nn++) {
              seg[nn] += xv * table[idx];
              idx += step;
              if (idx >= period) idx -= period;
            }
          }
          for (let nn = 0; nn < n + 120; nn++) {
            let w = 1;
            if (nn < 120) w = WINDOW[nn] / 32768;
            if (nn >= n) w = WINDOW[n + 119 - nn] / 32768;
            framebuf[blk * blocksize + nn] += (seg[nn] / 32768) * w;
          }
        }
      }
      this.tail[ch].set(framebuf.subarray(frameSize, frameSize + 120));
      const orig = Float32Array.from(framebuf.subarray(0, frameSize));
      const hist = this.hist[ch];
      const at = (pos) => {
        if (pos >= 0) return orig[pos];
        const hp = 1024 + pos;
        return hp >= 0 ? hist[hp] : 0;
      };
      for (let i = 0; i < frameSize; i++) {
        let add = 0;
        const t = this.pfPos + i;
        let periods = [this.pfPeriod, this.pfPeriod];
        let gains = [this.pfGains, this.pfGains];
        let weights = [0, 1];
        if (this.pfTransCount > 0) {
          const ntrans = Math.min(this.pfTransCount, 4);
          let best = -1;
          for (let k = 0; k < ntrans; k++) {
            const slot = (this.pfTransCount - ntrans + k) % 4;
            if (this.pfTransStart[slot] <= t) best = slot;
          }
          if (best >= 0) {
            periods = [this.pfTransOldPeriod[best], this.pfTransNewPeriod[best]];
            gains = [this.pfTransOldGains[best], this.pfTransNewGains[best]];
            const dt = t - this.pfTransStart[best];
            if (dt < 120) {
              const w = WINDOW[dt] / 32768;
              weights = [1 - w * w, w * w];
            }
          } else {
            const slot = (this.pfTransCount - ntrans) % 4;
            periods = [this.pfTransOldPeriod[slot], this.pfTransOldPeriod[slot]];
            gains = [this.pfTransOldGains[slot], this.pfTransOldGains[slot]];
          }
        }
        for (let which = 0; which < 2; which++) {
          const wgt = weights[which];
          if (wgt === 0) continue;
          const base = i - periods[which];
          add +=
            wgt *
            (gains[which][0] * at(base) +
              gains[which][1] * (at(base - 1) + at(base + 1)) +
              gains[which][2] * (at(base - 2) + at(base + 2)));
        }
        orig[i] += add;
      }
      if (frameSize < 1024) {
        hist.copyWithin(0, frameSize);
        hist.set(orig, 1024 - frameSize);
      }
      for (let i = 0; i < frameSize; i++) {
        const tmp = orig[i] + this.deemph[ch];
        this.deemph[ch] = tmp * 0.8500061;
        out[ch][i] = tmp;
      }
    }
    this.pfPos += frameSize;
    if (channels === 1) {
      this.energy.copyWithin(21, 0, 21);
    }
    this.prev2.set(this.prev1);
    this.prev1.set(this.energy);
    if (channels === 1) {
      this.prev1.copyWithin(21, 0, 21);
      this.prev2.copyWithin(21, 0, 21);
    }
    return out;
  }
}
