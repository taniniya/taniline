// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import { RingBuffer } from "./ring-buffer.mjs";

function checkBytesCount(bytes) {
  if (!Number.isInteger(bytes) || bytes < 0) {
    throw new RangeError("bytes must be a non-negative integer");
  }
}

function checkTime(value, name) {
  if (!Number.isFinite(value)) throw new RangeError(`${name} must be a finite number`);
}

export class CallStats {
  #now;
  #firstSeq = null;
  #highestSeq = null;
  #uniqueReceived = 0;
  #seen = new Set();
  #prevTransit = null;
  #jitterMs = 0;
  #pings = new Map();
  #rtt = { samples: 0, ewmaMs: 0, minMs: Infinity, maxMs: 0, lastMs: 0 };
  #level = { rms: 0, peak: 0, dbfs: -Infinity, maxPeak: 0 };
  #buckets = new Map();
  #totals = {
    sentPackets: 0,
    sentBytes: 0,
    receivedPackets: 0,
    receivedBytes: 0,
    duplicates: 0,
  };

  constructor(opts = {}) {
    if (opts === null) opts = {};
    if (typeof opts !== "object") throw new TypeError("opts must be an object");
    this.#now = opts.now ?? (() => performance.now());
    if (typeof this.#now !== "function") throw new TypeError("now must be a function");
    this.frameMs = opts.frameMs ?? 20;
    if (!Number.isFinite(this.frameMs) || this.frameMs <= 0) {
      throw new RangeError("frameMs must be a finite number > 0");
    }
    this.secondHistory = new RingBuffer(120);
  }

  #bucket(atMs) {
    const second = Math.floor(atMs / 1000);
    let bucket = this.#buckets.get(second);
    if (!bucket) {
      bucket = {
        second,
        sentPackets: 0,
        sentBytes: 0,
        receivedPackets: 0,
        receivedBytes: 0,
      };
      this.#buckets.set(second, bucket);
      for (const key of this.#buckets.keys()) {
        if (key < second - 120) this.#buckets.delete(key);
      }
      while (this.#buckets.size > 256) {
        const oldest = this.#buckets.keys().next().value;
        if (oldest === second) break;
        this.#buckets.delete(oldest);
      }
    }
    return bucket;
  }

  recordSent(bytes, atMs = this.#now()) {
    checkBytesCount(bytes);
    checkTime(atMs, "atMs");
    this.#totals.sentPackets++;
    this.#totals.sentBytes += bytes;
    const bucket = this.#bucket(atMs);
    bucket.sentPackets++;
    bucket.sentBytes += bytes;
  }

  recordReceived(seq, bytes, atMs = this.#now(), senderMs) {
    if (!Number.isInteger(seq)) throw new RangeError("seq must be an integer");
    checkBytesCount(bytes);
    checkTime(atMs, "atMs");
    if (senderMs !== undefined) checkTime(senderMs, "senderMs");
    const ext = this.#extend(seq);
    const duplicate = this.#seen.has(ext);
    if (duplicate) {
      this.#totals.duplicates++;
    } else {
      this.#seen.add(ext);
      this.#uniqueReceived++;
      if (this.#firstSeq === null || ext < this.#firstSeq) this.#firstSeq = ext;
      if (this.#highestSeq === null || ext > this.#highestSeq) {
        this.#highestSeq = ext;
      }
      if (this.#seen.size > 65536) {
        const floor = this.#highestSeq - 32767;
        for (const value of this.#seen) {
          if (value < floor) this.#seen.delete(value);
        }
      }
      const transit = atMs - (senderMs ?? ext * this.frameMs);
      if (this.#prevTransit !== null) {
        const d = Math.abs(transit - this.#prevTransit);
        this.#jitterMs += (d - this.#jitterMs) / 16;
      }
      this.#prevTransit = transit;
      this.#totals.receivedPackets++;
      this.#totals.receivedBytes += bytes;
      const bucket = this.#bucket(atMs);
      bucket.receivedPackets++;
      bucket.receivedBytes += bytes;
    }
    return { duplicate, lost: this.lostPackets };
  }

  #extend(seq) {
    const s = seq & 0xffff;
    if (this.#highestSeq === null) return s;
    let delta = (s - (this.#highestSeq & 0xffff)) & 0xffff;
    if (delta > 0x8000) delta -= 0x10000;
    return this.#highestSeq + delta;
  }

  get expectedPackets() {
    if (this.#firstSeq === null) return 0;
    return this.#highestSeq - this.#firstSeq + 1;
  }

  get lostPackets() {
    return Math.max(0, this.expectedPackets - this.#uniqueReceived);
  }

  get lossRate() {
    const expected = this.expectedPackets;
    return expected === 0 ? 0 : this.lostPackets / expected;
  }

  get jitterMs() {
    return this.#jitterMs;
  }

  recordPing(id, atMs = this.#now()) {
    checkTime(atMs, "atMs");
    this.#pings.set(id, atMs);
    if (this.#pings.size > 256) {
      this.#pings.delete(this.#pings.keys().next().value);
    }
  }

  recordPong(id, atMs = this.#now()) {
    checkTime(atMs, "atMs");
    const sentAt = this.#pings.get(id);
    if (sentAt === undefined) return null;
    this.#pings.delete(id);
    const rtt = Math.max(0, atMs - sentAt);
    this.recordRtt(rtt);
    return rtt;
  }

  recordRtt(rttMs) {
    if (!Number.isFinite(rttMs) || rttMs < 0) {
      throw new RangeError("rttMs must be a finite number >= 0");
    }
    const r = this.#rtt;
    r.samples++;
    r.lastMs = rttMs;
    r.ewmaMs = r.samples === 1 ? rttMs : r.ewmaMs + (rttMs - r.ewmaMs) / 8;
    if (rttMs < r.minMs) r.minMs = rttMs;
    if (rttMs > r.maxMs) r.maxMs = rttMs;
  }

  recordAudioLevel(frame) {
    const isView =
      ArrayBuffer.isView(frame) &&
      !(frame instanceof DataView) &&
      !(frame instanceof BigInt64Array) &&
      !(frame instanceof BigUint64Array);
    if (!isView && !Array.isArray(frame)) {
      throw new TypeError("frame must be a typed array or an array of numbers");
    }
    let sumSquares = 0;
    let peak = 0;
    for (let i = 0; i < frame.length; i++) {
      const sample = frame[i];
      if (typeof sample !== "number" || !Number.isFinite(sample)) {
        throw new TypeError("frame samples must be finite numbers");
      }
      const v = sample / 32768;
      sumSquares += v * v;
      const a = Math.abs(v);
      if (a > peak) peak = a;
    }
    const rms = frame.length === 0 ? 0 : Math.sqrt(sumSquares / frame.length);
    const dbfs = rms === 0 ? -Infinity : 20 * Math.log10(rms);
    this.#level = {
      rms,
      peak,
      dbfs,
      maxPeak: Math.max(this.#level.maxPeak, peak),
    };
    return { rms, peak, dbfs };
  }

  snapshot(atMs = this.#now()) {
    checkTime(atMs, "atMs");
    const currentSecond = Math.floor(atMs / 1000);
    const completed = this.#buckets.get(currentSecond - 1);
    const current = this.#buckets.get(currentSecond);
    const lastSecond = completed ?? current ?? {
      second: currentSecond,
      sentPackets: 0,
      sentBytes: 0,
      receivedPackets: 0,
      receivedBytes: 0,
    };
    const historyLast = this.secondHistory.last();
    if (completed && (historyLast === undefined || completed.second > historyLast.second)) {
      this.secondHistory.push({ ...completed });
    }
    return {
      atMs,
      totals: { ...this.#totals },
      expectedPackets: this.expectedPackets,
      lostPackets: this.lostPackets,
      lossRate: this.lossRate,
      jitterMs: this.#jitterMs,
      rtt: {
        samples: this.#rtt.samples,
        ewmaMs: this.#rtt.ewmaMs,
        minMs: this.#rtt.samples === 0 ? 0 : this.#rtt.minMs,
        maxMs: this.#rtt.maxMs,
        lastMs: this.#rtt.lastMs,
      },
      audio: { ...this.#level },
      lastSecond: { ...lastSecond },
    };
  }

  reset() {
    this.#firstSeq = null;
    this.#highestSeq = null;
    this.#uniqueReceived = 0;
    this.#seen.clear();
    this.#prevTransit = null;
    this.#jitterMs = 0;
    this.#pings.clear();
    this.#rtt = { samples: 0, ewmaMs: 0, minMs: Infinity, maxMs: 0, lastMs: 0 };
    this.#level = { rms: 0, peak: 0, dbfs: -Infinity, maxPeak: 0 };
    this.#buckets.clear();
    this.secondHistory.clear();
    this.#totals = {
      sentPackets: 0,
      sentBytes: 0,
      receivedPackets: 0,
      receivedBytes: 0,
      duplicates: 0,
    };
  }
}
