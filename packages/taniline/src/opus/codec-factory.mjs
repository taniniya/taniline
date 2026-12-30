// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import { CeltDecoder } from "./celt-decoder.mjs";
import { CeltEncoder } from "./celt-encoder.mjs";

export function createCeltCodec(options = {}) {
  const bitrate = options.bitrate ?? 32000;
  const bandwidth = options.bandwidth ?? "fullband";
  return {
    createEncoder(encoderOptions = {}) {
      const encoder = new CeltEncoder({
        channels: 1,
        bitrate: encoderOptions.bitrate ?? bitrate,
        frameDurationMs: encoderOptions.frameDurationMs ?? 20,
        bandwidth,
      });
      return {
        encode(frame) {
          const samples = frame instanceof Int16Array || frame instanceof Float32Array ? frame : frame.samples;
          return encoder.encode(samples);
        },
        close() {},
      };
    },
    createDecoder() {
      const decoder = new CeltDecoder({ channels: 1 });
      return {
        decode(packet) {
          const pcm = decoder.decode(packet);
          const samples = new Int16Array(pcm.length);
          for (let i = 0; i < pcm.length; i++) {
            const value = Math.max(-1, Math.min(1, pcm[i]));
            samples[i] = Math.round(value * 32767);
          }
          return { samples, sampleRate: 48000, channels: 1 };
        },
        close() {},
      };
    },
  };
}
