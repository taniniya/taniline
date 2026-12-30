// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  encodeQr, formatBits, versionBits, totalCodewords, dataCodewords,
  blockSpec, reedSolomonDivisor, reedSolomonRemainder,
} from "../src/qr/qr.mjs";

const ALIGNMENT = [
  [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
  [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54],
  [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70],
  [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82],
  [6, 30, 58, 86], [6, 34, 62, 90],
];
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

function functionMap(version) {
  const size = version * 4 + 17;
  const map = new Uint8Array(size * size);
  const set = (x, y) => { if (x >= 0 && x < size && y >= 0 && y < size) map[y * size + x] = 1; };
  for (let i = 0; i < size; i++) { set(6, i); set(i, 6); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]])
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) set(cx + dx, cy + dy);
  const centers = ALIGNMENT[version - 1];
  for (const cy of centers) for (const cx of centers) {
    const corner = (cx === centers[0] && cy === centers[0]) ||
      (cx === centers[0] && cy === centers.at(-1)) ||
      (cx === centers.at(-1) && cy === centers[0]);
    if (corner) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy);
  }
  for (let i = 0; i < 9; i++) { set(8, i); set(i, 8); }
  for (let i = 0; i < 8; i++) { set(size - 1 - i, 8); set(8, size - 1 - i); }
  if (version >= 7)
    for (let i = 0; i < 6; i++)
      for (let j = 0; j < 3; j++) { set(size - 11 + j, i); set(i, size - 11 + j); }
  return map;
}

const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x; LOG[x] = i;
    x <<= 1; if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
function syndromes(codewords, eccLen) {
  const out = [];
  for (let i = 0; i < eccLen; i++) {
    let s = 0;
    for (const c of codewords) s = mul(s, EXP[i]) ^ c;
    out.push(s);
  }
  return out;
}

function decodeQr(qr) {
  const { version, size, modules } = qr;
  const at = (x, y) => modules[y * size + x];

  let fmt = 0;
  for (let i = 0; i <= 5; i++) fmt |= at(8, i) << i;
  fmt |= at(8, 7) << 6;
  fmt |= at(8, 8) << 7;
  fmt |= at(7, 8) << 8;
  for (let i = 9; i < 15; i++) fmt |= at(14 - i, 8) << i;
  const unmasked = fmt ^ 0x5412;
  const levelBits = unmasked >>> 13;
  const level = levelBits === 0b01 ? "L" : levelBits === 0b00 ? "M" : "?";
  const mask = (unmasked >>> 10) & 7;
  assert.equal(fmt, formatBits(level, mask), "format BCH");

  const isFn = functionMap(version);
  const bits = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (isFn[y * size + x]) continue;
        bits.push(at(x, y) ^ (MASKS[mask](x, y) ? 1 : 0));
      }
    }
  }
  const total = totalCodewords(version);
  const codewords = new Uint8Array(total);
  for (let i = 0; i < total * 8; i++) codewords[i >> 3] |= bits[i] << (7 - (i & 7));

  const { eccPerBlock, numBlocks, dataCodewords: dataLen } = blockSpec(version, level);
  const shortLen = Math.floor(dataLen / numBlocks);
  const longCount = dataLen % numBlocks;
  const blockLens = Array.from({ length: numBlocks },
    (_, i) => shortLen + (i >= numBlocks - longCount ? 1 : 0));
  const blocks = blockLens.map((len) => ({ data: new Uint8Array(len), ecc: new Uint8Array(eccPerBlock) }));
  let p = 0;
  for (let i = 0; i < Math.max(...blockLens); i++)
    for (const b of blocks) if (i < b.data.length) b.data[i] = codewords[p++];
  for (let i = 0; i < eccPerBlock; i++)
    for (const b of blocks) b.ecc[i] = codewords[p++];
  for (const b of blocks) {
    const all = Uint8Array.from([...b.data, ...b.ecc]);
    assert.deepEqual(syndromes(all, eccPerBlock), new Array(eccPerBlock).fill(0), "RS syndrome");
  }
  const data = Uint8Array.from(blocks.flatMap((b) => [...b.data]));
  let pos = 0;
  const read = (n) => {
    let v = 0;
    for (let i = 0; i < n; i++, pos++) v = (v << 1) | ((data[pos >> 3] >>> (7 - (pos & 7))) & 1);
    return v;
  };
  assert.equal(read(4), 0b0100, "byte mode");
  const count = read(version <= 9 ? 8 : 16);
  const bytes = new Uint8Array(count);
  for (let i = 0; i < count; i++) bytes[i] = read(8);
  return { text: new TextDecoder().decode(bytes), level, mask };
}

test("known format and version information values", () => {
  assert.equal(formatBits("L", 0), 0b111011111000100);
  assert.equal(formatBits("M", 0), 0b101010000010010);
  assert.equal(formatBits("L", 4), 0b110011000101111);
  assert.equal(formatBits("M", 7), 0b100101010100000);
  assert.equal(versionBits(7), 0x07c94);
  assert.equal(versionBits(10), 0x0a4d3);
});

test("known codeword totals", () => {
  assert.equal(totalCodewords(1), 26);
  assert.equal(totalCodewords(10), 346);
  assert.equal(totalCodewords(20), 1085);
  assert.equal(dataCodewords(1, "L"), 19);
  assert.equal(dataCodewords(1, "M"), 16);
  assert.equal(dataCodewords(15, "L"), 523);
  assert.equal(dataCodewords(15, "M"), 415);
  assert.equal(dataCodewords(20, "L"), 861);
  assert.equal(dataCodewords(20, "M"), 669);
});

test("reed-solomon remainder makes syndromes zero", () => {
  const data = Uint8Array.from([0x40, 0xb4, 0x84, 0x54, 0xc4, 0xc4, 0xf2, 0x05, 0x74, 0xf5, 0x24, 0xc4, 0x40, 0xec, 0x11, 0xec]);
  const ecc = reedSolomonRemainder(data, reedSolomonDivisor(10));
  assert.deepEqual(syndromes(Uint8Array.from([...data, ...ecc]), 10), new Array(10).fill(0));
});

test("roundtrip short text both levels", () => {
  for (const level of ["L", "M"]) {
    const qr = encodeQr("HELLO WORLD", { errorCorrectionLevel: level });
    assert.equal(qr.version, 1);
    assert.equal(qr.size, 21);
    assert.equal(decodeQr(qr).text, "HELLO WORLD");
    assert.equal(decodeQr(qr).level, level);
  }
});

test("fixed mask module hash (regression)", () => {
  const qr = encodeQr("HELLO WORLD", { errorCorrectionLevel: "M" });
  let h = 0x811c9dc5;
  for (const b of qr.modules) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; }
  assert.equal(h.toString(16), "4d960b33");
});

test("version auto-selection at capacity boundaries", () => {
  assert.equal(encodeQr("a".repeat(17), { errorCorrectionLevel: "L" }).version, 1);
  assert.equal(encodeQr("a".repeat(18), { errorCorrectionLevel: "L" }).version, 2);
  assert.equal(encodeQr("a".repeat(14), { errorCorrectionLevel: "M" }).version, 1);
  assert.equal(encodeQr("a".repeat(15), { errorCorrectionLevel: "M" }).version, 2);
  assert.equal(encodeQr("a".repeat(213), { errorCorrectionLevel: "M" }).version, 10);
  assert.equal(encodeQr("a".repeat(214), { errorCorrectionLevel: "M" }).version, 11);
});

test("roundtrip LINE-like URL a few hundred chars", () => {
  const url = "https://line.me/R/ti/p/" + "Ab3-_.~".repeat(40);
  for (const level of ["L", "M"]) {
    const qr = encodeQr(url, { errorCorrectionLevel: level });
    assert.ok(qr.version >= 7, "exercises version info");
    assert.equal(decodeQr(qr).text, url);
  }
});

test("roundtrip UTF-8 Japanese and emoji", () => {
  const text = "来栖 朔夜 🎧 通話テスト";
  assert.equal(decodeQr(encodeQr(text)).text, text);
});

test("roundtrip every version 1-20 at level M", () => {
  for (let v = 1; v <= 20; v++) {
    const qr = encodeQr("x".repeat(10), { errorCorrectionLevel: "M", minVersion: v });
    assert.equal(qr.version, v);
    assert.equal(qr.size, v * 4 + 17);
    assert.equal(decodeQr(qr).text, "x".repeat(10));
  }
});

test("roundtrip near-maximum payloads", () => {
  const l = encodeQr("b".repeat(858), { errorCorrectionLevel: "L" });
  assert.equal(l.version, 20);
  assert.equal(decodeQr(l).text, "b".repeat(858));
  const m = encodeQr("b".repeat(666), { errorCorrectionLevel: "M" });
  assert.equal(m.version, 20);
  assert.equal(decodeQr(m).text, "b".repeat(666));
});

test("too long and bad level throw", () => {
  assert.throws(() => encodeQr("b".repeat(859), { errorCorrectionLevel: "L" }), RangeError);
  assert.throws(() => encodeQr("b".repeat(667), { errorCorrectionLevel: "M" }), RangeError);
  assert.throws(() => encodeQr("x", { errorCorrectionLevel: "Q" }), RangeError);
});

test("finder patterns and dark module present", () => {
  const qr = encodeQr("test");
  const at = (x, y) => qr.modules[y * qr.size + x];
  assert.equal(at(0, 0), 1);
  assert.equal(at(3, 3), 1);
  assert.equal(at(1, 1), 0);
  assert.equal(at(qr.size - 1, 0), 1);
  assert.equal(at(0, qr.size - 1), 1);
  assert.equal(at(8, qr.size - 8), 1);
});
