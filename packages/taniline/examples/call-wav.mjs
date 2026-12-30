// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
// Security: never commit or log credentials, QR URLs, PINs, tokens, or session data. Use a test account and protected storage.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createClient, createMemoryStorage } from "taniline";

const [to, wavPath] = process.argv.slice(2);
if (!to || !wavPath) {
  console.error("使い方: node examples/call-wav.mjs <相手のMID> <WAVファイル>");
  process.exit(2);
}

function readAscii(bytes, offset, length) {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function decodePcm16Wav(bytes) {
  if (
    bytes.length < 12
    || readAscii(bytes, 0, 4) !== "RIFF"
    || readAscii(bytes, 8, 4) !== "WAVE"
  ) {
    throw new Error("WAVファイルではありません");
  }

  let format = null;
  let data = null;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = readAscii(bytes, offset, 4);
    const size = new DataView(
      bytes.buffer,
      bytes.byteOffset + offset + 4,
      4,
    ).getUint32(0, true);
    const start = offset + 8;
    const end = Math.min(start + size, bytes.length);
    if (id === "fmt ") {
      if (end - start < 16) throw new Error("WAVのfmtが不正です");
      const view = new DataView(bytes.buffer, bytes.byteOffset + start, end - start);
      format = {
        audioFormat: view.getUint16(0, true),
        channels: view.getUint16(2, true),
        sampleRate: view.getUint32(4, true),
        bitsPerSample: view.getUint16(14, true),
      };
    } else if (id === "data") {
      data = bytes.subarray(start, end);
    }
    if (size > bytes.length) break;
    offset = start + size + (size % 2);
  }

  if (!format || !data) throw new Error("WAVのfmt/dataが見つかりません");
  if (format.audioFormat !== 1 || format.bitsPerSample !== 16) {
    throw new Error("16bit PCM WAVだけ対応しています");
  }
  if (format.channels < 1 || format.channels > 32 || format.sampleRate < 1 || format.sampleRate > 384000) {
    throw new Error("WAVの形式が不正です");
  }

  const frameCount = Math.floor(data.length / (2 * format.channels));
  if (frameCount === 0) throw new Error("WAVに音声データがありません");
  const mono = new Int16Array(frameCount);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let i = 0; i < frameCount; i++) {
    let sum = 0;
    for (let ch = 0; ch < format.channels; ch++) {
      sum += view.getInt16((i * format.channels + ch) * 2, true);
    }
    mono[i] = Math.round(sum / format.channels);
  }
  return { samples: mono, sampleRate: format.sampleRate };
}

function resampleTo48k(samples, sampleRate) {
  if (sampleRate === 48000) return samples;
  const length = Math.round((samples.length * 48000) / sampleRate);
  const out = new Int16Array(length);
  for (let i = 0; i < length; i++) {
    const pos = (i * sampleRate) / 48000;
    const index = Math.floor(pos);
    const fraction = pos - index;
    const a = samples[index] ?? 0;
    const b = samples[index + 1] ?? a;
    out[i] = Math.round(a + (b - a) * fraction);
  }
  return out;
}

async function loadCodec() {
  const modulePath = process.env.AMECALL_CODEC_MODULE;
  if (!modulePath) return undefined;
  const loaded = await import(pathToFileURL(resolve(modulePath)).href);
  const codec = loaded.default ?? loaded.codec;
  if (typeof codec?.createEncoder !== "function" || typeof codec?.createDecoder !== "function") {
    throw new Error("コーデックモジュールはAudioCodecFactoryをexportしてください");
  }
  return codec;
}

function errorText(error) {
  const code = typeof error?.code === "string" ? `${error.code} ` : "";
  const message = typeof error?.message === "string" ? error.message : String(error);
  return `${code}${message}`;
}

function sleep20(signal) {
  return new Promise((resolvePromise) => {
    if (signal.aborted) {
      resolvePromise();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolvePromise();
    };
    const timer = setTimeout(done, 20);
    signal.addEventListener("abort", done, { once: true });
  });
}

let client = null;
let session = null;
let shuttingDown = false;

async function shutdown(exitCode) {
  if (shuttingDown) {
    process.exit(exitCode);
  }
  shuttingDown = true;
  try {
    await session?.hangup("shutdown");
  } catch {}
  try {
    await client?.close();
  } catch {}
  process.exit(exitCode);
}

process.on("SIGINT", () => {
  void shutdown(130);
});
process.on("SIGTERM", () => {
  void shutdown(143);
});

try {
  const wav = decodePcm16Wav(await readFile(wavPath));
  const samples = resampleTo48k(wav.samples, wav.sampleRate);
  if (samples.length === 0) throw new Error("WAVに音声データがありません");
  const codec = await loadCodec();

  client = createClient({
    device: "android-secondary",
    storage: createMemoryStorage(),
    codec,
  });

  if (process.env.AMECALL_TOKEN) {
    await client.loginWithAuthToken(process.env.AMECALL_TOKEN);
  } else {
    await client.loginWithQR({
      onQr(url) {
        console.log(`QRログイン用URL: ${url}`);
      },
      onPin(pin) {
        console.log(`PIN: ${pin}`);
      },
    });
  }

  const source = {
    async *frames(signal) {
      let offset = 0;
      while (!signal.aborted && offset < samples.length) {
        const frame = new Int16Array(960);
        frame.set(samples.subarray(offset, offset + 960));
        offset += 960;
        yield { samples: frame, sampleRate: 48000, channels: 1 };
        if (offset < samples.length) await sleep20(signal);
      }
    },
  };

  const sink = {
    write() {},
  };

  session = client.call(to, {
    audioMode: "pcm",
    audioSource: source,
    audioSink: sink,
  });

  session.on("state", (state) => console.log(`state: ${state}`));
  session.on("stats", (stats) => {
    const sent = Number(stats?.packetsSent ?? 0);
    const loss = Number(stats?.lossRate ?? 0) * 100;
    const jitter = Number(stats?.jitterMs ?? 0);
    console.log(`sent=${sent} loss=${loss.toFixed(1)}% jitter=${jitter.toFixed(1)}ms`);
  });
  session.on("error", (error) => console.error(errorText(error)));

  await session.ready;
  console.log("通話を開始しました。WAVの再生が終わるまで待機します。");
  const durationMs = Math.ceil((samples.length / 48000) * 1000) + 1000;
  let timer = null;
  try {
    await Promise.race([
      session.ended,
      new Promise((resolvePromise) => {
        timer = setTimeout(resolvePromise, durationMs);
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
} catch (error) {
  console.error(errorText(error));
  process.exitCode = 1;
} finally {
  try {
    await session?.hangup("playback-finished");
  } catch {}
  try {
    await client?.close();
  } catch {}
}
