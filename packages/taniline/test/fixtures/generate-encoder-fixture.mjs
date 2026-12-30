// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import { execFileSync } from "node:child_process";
import { writeFileSync, readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CeltEncoder } from "../../src/opus/celt-encoder.mjs";

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    table[i] = r >>> 0;
  }
  return table;
})();

function oggCrc(data) {
  let crc = 0;
  for (const b of data) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ b) & 255]) >>> 0;
  return crc;
}

function oggPage(packets, granule, serial, seq, bos, eos) {
  const segments = [];
  let total = 0;
  for (const p of packets) {
    total += p.length;
    let n = p.length;
    while (n >= 255) {
      segments.push(255);
      n -= 255;
    }
    segments.push(n);
  }
  const page = new Uint8Array(27 + segments.length + total);
  const dv = new DataView(page.buffer);
  page.set([0x4f, 0x67, 0x67, 0x53, 0], 0);
  page[5] = (bos ? 2 : 0) | (eos ? 4 : 0);
  dv.setBigUint64(6, BigInt(granule), true);
  dv.setUint32(14, serial, true);
  dv.setUint32(18, seq, true);
  page[26] = segments.length;
  page.set(segments, 27);
  let off = 27 + segments.length;
  for (const p of packets) {
    page.set(p, off);
    off += p.length;
  }
  dv.setUint32(22, oggCrc(page), true);
  return page;
}

function opusHead(channels, preskip) {
  const head = new Uint8Array(19);
  const dv = new DataView(head.buffer);
  head.set(new TextEncoder().encode("OpusHead"), 0);
  head[8] = 1;
  head[9] = channels;
  dv.setUint16(10, preskip, true);
  dv.setUint32(12, 48000, true);
  dv.setInt16(16, 0, true);
  head[18] = 0;
  return head;
}

function opusTags() {
  const vendor = new TextEncoder().encode("taniline");
  const tags = new Uint8Array(8 + 4 + vendor.length + 4);
  const dv = new DataView(tags.buffer);
  tags.set(new TextEncoder().encode("OpusTags"), 0);
  dv.setUint32(8, vendor.length, true);
  tags.set(vendor, 12);
  dv.setUint32(12 + vendor.length, 0, true);
  return tags;
}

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
  return {
    correlation: sab / Math.sqrt(sa * sb),
    snrDb: 10 * Math.log10(sa / se),
    rmsDecoded: Math.sqrt(sb / orig.length),
  };
}

const cases = [
  { name: "mono_fb20_32k", bitrate: 32000, bandwidth: "fullband", frameDurationMs: 20 },
  { name: "mono_wb20_32k", bitrate: 32000, bandwidth: "wideband", frameDurationMs: 20 },
  { name: "mono_fb20_16k", bitrate: 16000, bandwidth: "fullband", frameDurationMs: 20 },
  { name: "mono_fb10_32k", bitrate: 32000, bandwidth: "fullband", frameDurationMs: 10 },
];

const dir = mkdtempSync(join(tmpdir(), "taniline-opus-"));
const ffmpegVersion = execFileSync("ffmpeg", ["-version"], { encoding: "utf8" })
  .split("\n")[0]
  .trim();
const outCases = [];
for (const c of cases) {
  const enc = new CeltEncoder(c);
  const fs = enc.frameSize;
  const frames = Math.round(48000 / fs);
  const x = voiceSignal(fs * frames);
  const packets = [];
  for (let f = 0; f < frames; f++) {
    packets.push(enc.encode(x.subarray(f * fs, (f + 1) * fs)));
  }
  const serial = 0x414d4543;
  const pages = [
    oggPage([opusHead(1, 120)], 0, serial, 0, true, false),
    oggPage([opusTags()], 0, serial, 1, false, false),
  ];
  packets.forEach((p, i) => {
    pages.push(
      oggPage([p], (i + 1) * fs + 120, serial, i + 2, false, i === packets.length - 1),
    );
  });
  const oggPath = join(dir, `${c.name}.opus`);
  const rawPath = join(dir, `${c.name}.f32`);
  writeFileSync(oggPath, Buffer.concat(pages.map((p) => Buffer.from(p))));
  execFileSync("ffmpeg", [
    "-v", "error", "-y", "-i", oggPath,
    "-f", "f32le", "-ac", "1", "-ar", "48000", rawPath,
  ]);
  const raw = readFileSync(rawPath);
  const dec = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
  const m = metrics(x.subarray(9600, 38400), dec.subarray(9600), 0);
  outCases.push({
    ...c,
    packets: packets.map((p) => Buffer.from(p).toString("hex")),
    ffmpeg: {
      decodedSamples: dec.length,
      correlation: m.correlation,
      snrDb: m.snrDb,
      rmsDecoded: m.rmsDecoded,
    },
  });
  console.log(c.name, "ffmpeg corr", m.correlation.toFixed(4), "snr", m.snrDb.toFixed(2), "samples", dec.length);
}

const fixture = {
  generated: new Date().toISOString(),
  ffmpegVersion,
  note: "Packets generated by the in-repo CeltEncoder; ffmpeg (libopus) decoded the Ogg Opus files. Correlation is against the original voice-like signal after preskip trim.",
  cases: outCases,
};
writeFileSync(
  new URL("./opus-encoder.json", import.meta.url),
  JSON.stringify(fixture, null, 1),
);
console.log("wrote opus-encoder.json");
