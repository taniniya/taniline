// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import { RingBuffer } from "./ring-buffer.mjs";

export class PacketLossConcealer {
  #history;
  #pitch = 0;
  #missingRun = 0;
  #lastOutputTail = 0;
  #counters = { real: 0, concealed: 0, maxRun: 0 };

  constructor(opts = {}) {
    if (opts === null) opts = {};
    if (typeof opts !== "object") throw new TypeError("opts must be an object");
    this.sampleRate = opts.sampleRate ?? 48000;
    this.frameSamples = opts.frameSamples ?? 960;
    this.decay = opts.decay ?? 0.82;
    this.maxFadeFrames = opts.maxFadeFrames ?? 12;
    this.crossfadeSamples = opts.crossfadeSamples ?? 64;
    const minPitchHz = opts.minPitchHz ?? 70;
    const maxPitchHz = opts.maxPitchHz ?? 400;
    if (!Number.isFinite(this.sampleRate) || this.sampleRate <= 0 || this.sampleRate > 768000) {
      throw new RangeError("sampleRate must be a finite number in (0, 768000]");
    }
    if (
      !Number.isInteger(this.frameSamples) ||
      this.frameSamples < 1 ||
      this.frameSamples > 1000000
    ) {
      throw new RangeError("frameSamples must be an integer in [1, 1000000]");
    }
    if (!Number.isFinite(this.decay) || this.decay < 0 || this.decay > 1) {
      throw new RangeError("decay must be a finite number in [0, 1]");
    }
    if (
      !Number.isInteger(this.maxFadeFrames) ||
      this.maxFadeFrames < 0 ||
      this.maxFadeFrames > 10000
    ) {
      throw new RangeError("maxFadeFrames must be an integer in [0, 10000]");
    }
    if (!Number.isInteger(this.crossfadeSamples) || this.crossfadeSamples < 0) {
      throw new RangeError("crossfadeSamples must be a non-negative integer");
    }
    if (
      !Number.isFinite(minPitchHz) ||
      !Number.isFinite(maxPitchHz) ||
      minPitchHz <= 0 ||
      maxPitchHz < minPitchHz
    ) {
      throw new RangeError("invalid pitch range");
    }
    this.minPeriod = Math.max(2, Math.floor(this.sampleRate / maxPitchHz));
    this.maxPeriod = Math.min(
      Math.floor(this.frameSamples / 2),
      Math.ceil(this.sampleRate / minPitchHz),
    );
    this.#history = new RingBuffer(4);
  }

  get missingRun() {
    return this.#missingRun;
  }

  process(frame) {
    if (frame === null || frame === undefined) return this.#conceal();
    if (!(frame instanceof Int16Array)) {
      throw new TypeError("frame must be Int16Array or null");
    }
    const out = new Int16Array(this.frameSamples);
    out.set(frame.subarray(0, this.frameSamples));

    if (this.#missingRun > 0 && this.#history.size > 0) {
      const predicted = this.#synthesize(this.#missingRun + 1);
      const n = Math.min(this.crossfadeSamples, this.frameSamples);
      for (let i = 0; i < n; i++) {
        const w = (i + 1) / (n + 1);
        out[i] = clamp16(predicted[i] * (1 - w) + out[i] * w);
      }
    }

    this.#history.push(Int16Array.from(out));
    this.#pitch =
      this.maxPeriod >= this.minPeriod
        ? estimatePitch(out, this.minPeriod, this.maxPeriod)
        : 0;
    this.#missingRun = 0;
    this.#lastOutputTail = out[this.frameSamples - 1];
    this.#counters.real++;
    return out;
  }

  #conceal() {
    this.#missingRun++;
    this.#counters.concealed++;
    if (this.#missingRun > this.#counters.maxRun) {
      this.#counters.maxRun = this.#missingRun;
    }
    const out = this.#synthesize(this.#missingRun);
    this.#lastOutputTail = out[this.frameSamples - 1];
    return out;
  }

  #synthesize(run) {
    const out = new Int16Array(this.frameSamples);
    const last = this.#history.last();
    if (!last || run > this.maxFadeFrames) return out;

    const period =
      this.#pitch >= this.minPeriod && this.#pitch <= this.maxPeriod
        ? this.#pitch
        : Math.min(240, this.frameSamples);
    const gain = Math.pow(this.decay, run);
    const fadeOut =
      run === this.maxFadeFrames
        ? (i) => 1 - i / this.frameSamples
        : () => 1;

    const seedStart = this.frameSamples - period;
    for (let i = 0; i < this.frameSamples; i++) {
      const src = last[seedStart + (i % period)];
      out[i] = clamp16(src * gain * fadeOut(i));
    }

    const n = Math.min(16, this.frameSamples);
    for (let i = 0; i < n; i++) {
      const w = (i + 1) / (n + 1);
      out[i] = clamp16(this.#lastOutputTail * (1 - w) + out[i] * w);
    }
    return out;
  }

  stats() {
    return {
      ...this.#counters,
      missingRun: this.#missingRun,
      pitchPeriod: this.#pitch,
    };
  }

  reset() {
    this.#history.clear();
    this.#pitch = 0;
    this.#missingRun = 0;
    this.#lastOutputTail = 0;
    this.#counters = { real: 0, concealed: 0, maxRun: 0 };
  }
}

export function estimatePitch(frame, minPeriod, maxPeriod) {
  const isView =
    ArrayBuffer.isView(frame) &&
    !(frame instanceof DataView) &&
    !(frame instanceof BigInt64Array) &&
    !(frame instanceof BigUint64Array);
  if (!isView && !Array.isArray(frame)) {
    throw new TypeError("frame must be a typed array or an array of numbers");
  }
  if (!Number.isInteger(minPeriod) || minPeriod < 1) {
    throw new RangeError("minPeriod must be a positive integer");
  }
  if (!Number.isInteger(maxPeriod) || maxPeriod < 1) {
    throw new RangeError("maxPeriod must be a positive integer");
  }
  const n = Math.min(frame.length, 8192);
  if (n < 2 || minPeriod > n - 1) return 0;
  const lastPeriod = Math.min(maxPeriod, n - 1);
  let energy = 0;
  for (let i = 0; i < n; i++) {
    const value = frame[i];
    if (typeof value !== "number" || !Number.isFinite(value)) return 0;
    energy += value * value;
  }
  if (energy === 0 || !Number.isFinite(energy)) return 0;

  let bestPeriod = 0;
  let bestScore = 0;
  for (let period = minPeriod; period <= lastPeriod; period++) {
    let corr = 0;
    const limit = n - period;
    for (let i = 0; i < limit; i++) corr += frame[i] * frame[i + period];
    const score = corr / limit;
    if (score > bestScore) {
      bestScore = score;
      bestPeriod = period;
    }
  }
  const normalized = bestScore / (energy / n);
  return normalized > 0.3 ? bestPeriod : 0;
}

function clamp16(value) {
  const v = Math.round(value);
  return v > 32767 ? 32767 : v < -32768 ? -32768 : v;
}
