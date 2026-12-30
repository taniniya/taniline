// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CeltEncoder, CeltDecoder, parseOpusPacket } from "../src/opus/index.mjs";
import { _internals } from "../src/opus/celt-encoder.mjs";

const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/opus-encoder.json", import.meta.url), "utf8"),
);
const fromHex = (hex) => new Uint8Array(Buffer.from(hex, "hex"));

function voiceSignal(n) {
  const x = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / 48000;
    const f0 = 140 + 30 * Math.sin(2 * Math.PI * 5 * t);
    phase += (2 * Math.PI * f0) / 48000;
    let v = 0;
    const amps = [1, 0.6, 0.35, 0.22, 0.12, 0.07, 0.04];
    for (let h = 0; h < amps.length; h++) v += amps[h] * Math.sin(phase * (h + 1) + h * 0.3);
    x[i] = 0.28 * (0.7 + 0.3 * Math.sin(2 * Math.PI * 2.3 * t)) * v;
  }
  return x;
}

function noiseSignal(n) {
  const x = new Float32Array(n);
  let s = 12345;
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    x[i] = (s / 4294967296 - 0.5) * 0.5;
  }
  return x;
}

function metrics(orig, dec, lag) {
  let sa = 0;
  let sb = 0;
  let sab = 0;
  let se = 0;
  for (let i = 0; i < orig.length; i++) {
    const j = i + lag;
    if (j < 0 || j >= dec.length) continue;
    sa += orig[i] * orig[i];
    sb += dec[j] * dec[j];
    sab += orig[i] * dec[j];
    se += (orig[i] - dec[j]) ** 2;
  }
  return { correlation: sab / Math.sqrt(sa * sb), snrDb: 10 * Math.log10(sa / se) };
}

function roundtrip(x, opts) {
  const enc = new CeltEncoder(opts);
  const dec = new CeltDecoder();
  const fs = enc.frameSize;
  const frames = Math.floor(x.length / fs);
  const out = new Float32Array(fs * frames);
  const packets = [];
  for (let f = 0; f < frames; f++) {
    const p = enc.encode(x.subarray(f * fs, (f + 1) * fs));
    packets.push(p);
    out.set(dec.decode(p), f * fs);
  }
  return { packets, out, fs };
}

test("voice-like signal roundtrips at 32kbps mono FB 20ms", () => {
  const x = voiceSignal(960 * 40);
  const { packets, out } = roundtrip(x, { bitrate: 32000, bandwidth: "fullband" });
  const m = metrics(x.subarray(9600, 33600), out.subarray(9600), 120);
  assert.ok(m.correlation > 0.9, `correlation ${m.correlation}`);
  assert.ok(m.snrDb > 12, `snr ${m.snrDb}`);
  for (const p of packets) {
    const parsed = parseOpusPacket(p);
    assert.equal(parsed.code, 0);
    assert.equal(parsed.config, 31);
    assert.equal(parsed.channels, 1);
    assert.equal(p.length, 80);
  }
});

test("voice-like signal roundtrips at 32kbps mono WB and 16kbps FB", () => {
  const x = voiceSignal(960 * 40);
  for (const opts of [
    { bitrate: 32000, bandwidth: "wideband", config: 23 },
    { bitrate: 16000, bandwidth: "fullband", config: 31 },
  ]) {
    const { packets, out } = roundtrip(x, opts);
    const m = metrics(x.subarray(9600, 33600), out.subarray(9600), 120);
    assert.ok(m.correlation > 0.9, `${opts.bandwidth} correlation ${m.correlation}`);
    assert.equal(parseOpusPacket(packets[0]).config, opts.config);
  }
});

test("10ms frames roundtrip", () => {
  const x = voiceSignal(480 * 80);
  const { packets, out } = roundtrip(x, {
    bitrate: 32000,
    bandwidth: "fullband",
    frameDurationMs: 10,
  });
  const m = metrics(x.subarray(9600, 33600), out.subarray(9600), 120);
  assert.ok(m.correlation > 0.9, `correlation ${m.correlation}`);
  assert.equal(parseOpusPacket(packets[0]).config, 30);
  assert.equal(packets[0].length, 40);
});

test("noise roundtrips without blowup", () => {
  const x = noiseSignal(960 * 40);
  const { out } = roundtrip(x, { bitrate: 32000 });
  const m = metrics(x.subarray(9600, 33600), out.subarray(9600), 120);
  assert.ok(m.correlation > 0.35, `correlation ${m.correlation}`);
  for (const v of out) assert.ok(Number.isFinite(v) && Math.abs(v) < 2);
});

test("silence encodes to a small packet and decodes near silent", () => {
  const enc = new CeltEncoder({ bitrate: 32000 });
  const dec = new CeltDecoder();
  const p = enc.encode(new Float32Array(960));
  assert.ok(p.length <= 4, `silence packet ${p.length} bytes`);
  const out = dec.decode(p);
  const rms = Math.sqrt(out.reduce((s, v) => s + v * v, 0) / out.length);
  assert.ok(rms < 0.001, `silence rms ${rms}`);
});

test("bitrate stays within 20 percent of target", () => {
  const x = voiceSignal(960 * 20);
  for (const bitrate of [16000, 24000, 32000, 48000, 64000]) {
    const { packets } = roundtrip(x, { bitrate });
    const bytes = packets.reduce((s, p) => s + p.length, 0);
    const actual = (bytes / packets.length) * 8 * 50;
    assert.ok(
      Math.abs(actual - bitrate) / bitrate <= 0.2,
      `target ${bitrate} actual ${actual}`,
    );
  }
});

test("Int16 input, reset determinism and setBitrate", () => {
  const x = voiceSignal(960 * 5);
  const x16 = new Int16Array(x.length);
  for (let i = 0; i < x.length; i++) x16[i] = Math.round(x[i] * 32768);
  const enc = new CeltEncoder({ bitrate: 32000 });
  const first = [];
  for (let f = 0; f < 5; f++) first.push(enc.encode(x16.subarray(f * 960, (f + 1) * 960)));
  enc.reset();
  for (let f = 0; f < 5; f++) {
    assert.deepEqual(enc.encode(x16.subarray(f * 960, (f + 1) * 960)), first[f]);
  }
  enc.setBitrate(64000);
  assert.equal(enc.encode(x.subarray(0, 960)).length, 160);
  assert.throws(() => enc.setBitrate(0), RangeError);
  assert.throws(() => enc.encode(new Float32Array(100)), RangeError);
  assert.throws(() => new CeltEncoder({ channels: 2 }), RangeError);
  assert.throws(() => new CeltEncoder({ frameDurationMs: 30 }), RangeError);
});

test("pulse index is a bijection onto the codebook", () => {
  const { encodePulsesIndex, pulseCounts } = _internals;
  const n = 4;
  const k = 3;
  const u = pulseCounts(n, k);
  const total = u[k] + u[k + 1];
  const seen = new Set();
  const iy = new Int32Array(n);
  const walk = (pos, remaining) => {
    if (pos === n - 1) {
      for (const s of remaining === 0 ? [0] : [remaining, -remaining]) {
        iy[pos] = s;
        seen.add(encodePulsesIndex(iy, k));
      }
      return;
    }
    for (let v = -remaining; v <= remaining; v++) {
      iy[pos] = v;
      walk(pos + 1, remaining - Math.abs(v));
    }
  };
  walk(0, k);
  assert.equal(seen.size, total);
  for (const idx of seen) assert.ok(idx >= 0 && idx < total);
});

test("inverse rotation undoes spreading rotation", () => {
  const { expRotation, inverseExpRotation } = _internals;
  const x = new Float32Array(64);
  let s = 999;
  for (let i = 0; i < x.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    x[i] = s / 4294967296 - 0.5;
  }
  const y = Float32Array.from(x);
  expRotation(y, 1, 8, 2);
  inverseExpRotation(y, 1, 8, 2);
  for (let i = 0; i < x.length; i++) {
    assert.ok(Math.abs(y[i] - x[i]) < 1e-5, `index ${i}: ${y[i]} vs ${x[i]}`);
  }
});

for (const c of fixture.cases) {
  test(`fixture packets decode and ffmpeg record is sane: ${c.name}`, () => {
    const dec = new CeltDecoder();
    const packets = c.packets.map(fromHex);
    const fs = c.frameDurationMs === 10 ? 480 : 960;
    const out = new Float32Array(fs * packets.length);
    packets.forEach((p, i) => out.set(dec.decode(p), i * fs));
    const x = voiceSignal(fs * packets.length);
    const m = metrics(x.subarray(9600, 33600), out.subarray(9600), 120);
    assert.ok(m.correlation > 0.9, `correlation ${m.correlation}`);
    assert.ok(c.ffmpeg.correlation > 0.9, `ffmpeg correlation ${c.ffmpeg.correlation}`);
    assert.ok(c.ffmpeg.decodedSamples > 40000);
    assert.ok(fixture.ffmpegVersion.includes("ffmpeg"));
  });
}
