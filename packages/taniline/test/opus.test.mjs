// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CeltDecoder,
  UnsupportedOpusModeError,
  parseOpusPacket,
  describeConfig,
  opusMode,
  opusBandwidth,
} from "../src/opus/index.mjs";

const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/opus-celt.json", import.meta.url), "utf8"),
);
const fromHex = (hex) => new Uint8Array(Buffer.from(hex, "hex"));

function decodeAll(c) {
  const dec = new CeltDecoder({ channels: c.channels });
  const parts = c.packets.map((hex) => dec.decode(fromHex(hex)));
  const total = parts.reduce((s, a) => s + a.length, 0);
  const out = new Float32Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out.subarray(c.preskip * c.channels);
}

test("describeConfig covers silk/hybrid/celt", () => {
  assert.equal(opusMode(0), "silk");
  assert.equal(opusMode(11), "silk");
  assert.equal(opusMode(12), "hybrid");
  assert.equal(opusMode(15), "hybrid");
  assert.equal(opusMode(16), "celt");
  assert.equal(opusMode(31), "celt");
  assert.equal(opusBandwidth(16), "NB");
  assert.equal(opusBandwidth(23), "WB");
  assert.equal(opusBandwidth(27), "SWB");
  assert.equal(opusBandwidth(31), "FB");
  assert.deepEqual(
    [16, 17, 18, 19].map((c) => describeConfig(c).frameSamples),
    [120, 240, 480, 960],
  );
  assert.equal(describeConfig(19).celtEndBand, 13);
  assert.equal(describeConfig(23).celtEndBand, 17);
  assert.equal(describeConfig(27).celtEndBand, 19);
  assert.equal(describeConfig(31).celtEndBand, 21);
  assert.throws(() => describeConfig(32), RangeError);
});

test("packet parser handles codes 0-3 and padding", () => {
  const toc = (31 << 3) | 4;
  let p = parseOpusPacket(new Uint8Array([toc, 1, 2, 3]));
  assert.equal(p.config, 31);
  assert.equal(p.channels, 2);
  assert.deepEqual(p.frameSizes, [3]);

  p = parseOpusPacket(new Uint8Array([toc | 1, 1, 2, 3, 4]));
  assert.deepEqual(p.frameSizes, [2, 2]);

  p = parseOpusPacket(new Uint8Array([toc | 2, 2, 9, 9, 8]));
  assert.deepEqual(p.frameSizes, [2, 1]);
  assert.equal(p.headerLength, 2);

  p = parseOpusPacket(new Uint8Array([toc | 3, 0x80 | 3, 2, 1, 9, 9, 8, 7, 7, 7]));
  assert.deepEqual(p.frameSizes, [2, 1, 3]);

  p = parseOpusPacket(new Uint8Array([toc | 3, 0x40 | 2, 2, 9, 9, 8, 8, 0, 0]));
  assert.deepEqual(p.frameSizes, [2, 2]);
  assert.equal(p.paddingLength, 2);

  assert.throws(() => parseOpusPacket(new Uint8Array([])), /empty/);
  assert.throws(() => parseOpusPacket(new Uint8Array([toc | 1, 1])), /odd/);
  assert.throws(() => parseOpusPacket(new Uint8Array([toc | 3, 0])), /zero/);
});

for (const c of fixture.cases) {
  test(`CELT decode matches ffmpeg reference: ${c.name}`, () => {
    const pcm = decodeAll(c);
    assert.equal(pcm.length, c.expectedSamples * c.channels);
    let sum = 0;
    let peak = 0;
    for (const v of pcm) {
      assert.ok(Number.isFinite(v));
      sum += v * v;
      peak = Math.max(peak, Math.abs(v));
    }
    const rms = Math.sqrt(sum / pcm.length);
    assert.ok(Math.abs(rms - c.rms) / c.rms < 0.01, `rms ${rms} vs ${c.rms}`);
    assert.ok(Math.abs(peak - c.peak) < 0.02, `peak ${peak} vs ${c.peak}`);
    let sa = 0;
    let sb = 0;
    let sab = 0;
    let maxErr = 0;
    for (let i = 0; i < c.decimated.length; i++) {
      const a = pcm[i * 48 * c.channels];
      const b = c.decimated[i];
      sa += a * a;
      sb += b * b;
      sab += a * b;
      maxErr = Math.max(maxErr, Math.abs(a - b));
    }
    const corr = sab / Math.sqrt(sa * sb);
    assert.ok(corr > 0.999, `correlation ${corr}`);
    assert.ok(maxErr < 0.02, `max decimated error ${maxErr}`);
  });
}

test("SILK and hybrid packets throw UnsupportedOpusModeError", () => {
  const dec = new CeltDecoder();
  for (const hex of fixture.silkPackets) {
    assert.throws(
      () => dec.decode(fromHex(hex)),
      (e) => e instanceof UnsupportedOpusModeError && e.mode === "silk" && e.config < 12,
    );
  }
  for (const hex of fixture.hybridPackets) {
    assert.throws(
      () => dec.decode(fromHex(hex)),
      (e) => e instanceof UnsupportedOpusModeError && e.mode === "hybrid",
    );
  }
});

test("multi-frame packet decodes like sequential packets", () => {
  const c = fixture.cases[0];
  const p1 = fromHex(c.packets[5]);
  const p2 = fromHex(c.packets[6]);
  const toc = (p1[0] & 0xfc) | 3;
  const combined = new Uint8Array(3 + (p1.length - 1) + (p2.length - 1));
  combined[0] = toc;
  combined[1] = 0x80 | 2;
  combined[2] = p1.length - 1;
  combined.set(p1.subarray(1), 3);
  combined.set(p2.subarray(1), 3 + p1.length - 1);

  const a = new CeltDecoder();
  for (let i = 0; i < 5; i++) a.decode(fromHex(c.packets[i]));
  const seq = [a.decode(p1), a.decode(p2)];
  const b = new CeltDecoder();
  for (let i = 0; i < 5; i++) b.decode(fromHex(c.packets[i]));
  const multi = b.decode(combined);
  assert.equal(multi.length, seq[0].length + seq[1].length);
  for (let i = 0; i < seq[0].length; i++) assert.equal(multi[i], seq[0][i]);
  for (let i = 0; i < seq[1].length; i++) {
    assert.equal(multi[seq[0].length + i], seq[1][i]);
  }
});

test("PLC generates decaying audio and decoding can resume", () => {
  const c = fixture.cases[0];
  const dec = new CeltDecoder();
  for (let i = 0; i < 10; i++) dec.decode(fromHex(c.packets[i]));
  const rmsOf = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
  const plc1 = dec.decode(null);
  const plc2 = dec.decode(null);
  const plc3 = dec.decode(null);
  assert.equal(plc1.length, 960);
  for (const v of plc1) assert.ok(Number.isFinite(v));
  assert.ok(rmsOf(plc1) > 0, "PLC should not be silent right after audio");
  assert.ok(rmsOf(plc3) < rmsOf(plc1), "PLC should decay");
  const resumed = dec.decode(fromHex(c.packets[13]));
  assert.equal(resumed.length, 960);
  for (const v of resumed) assert.ok(Number.isFinite(v));
});

test("reset restores initial state", () => {
  const c = fixture.cases[0];
  const dec = new CeltDecoder();
  const first = c.packets.slice(0, 5).map((hex) => dec.decode(fromHex(hex)));
  dec.reset();
  const second = c.packets.slice(0, 5).map((hex) => dec.decode(fromHex(hex)));
  for (let i = 0; i < first.length; i++) assert.deepEqual(second[i], first[i]);
});

test("channel conversion between packet and decoder", () => {
  const stereo = fixture.cases.find((c) => c.channels === 2);
  const monoDec = new CeltDecoder({ channels: 1 });
  assert.equal(monoDec.decode(fromHex(stereo.packets[0])).length, 960);
  const mono = fixture.cases[0];
  const stereoDec = new CeltDecoder({ channels: 2 });
  assert.equal(stereoDec.decode(fromHex(mono.packets[0])).length, 1920);
});

test("empty CELT frame decodes to silence on a fresh decoder", () => {
  const dec = new CeltDecoder();
  const out = dec.decode(new Uint8Array([31 << 3]));
  assert.equal(out.length, 960);
  assert.ok(out.every((v) => v === 0));
});
