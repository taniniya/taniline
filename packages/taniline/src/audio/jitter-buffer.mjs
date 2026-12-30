// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
export class JitterBuffer {
  #buffer = new Map();
  #now;
  #nextSeq = null;
  #highestSeq = null;
  #started = false;
  #firstArrivalAt = null;
  #prevTransit = null;
  #jitterMs = 0;
  #targetDelayMs;
  #holdRun = 0;
  #counters;

  constructor(opts = {}) {
    if (opts === null) opts = {};
    if (typeof opts !== "object") throw new TypeError("opts must be an object");
    this.frameMs = opts.frameMs ?? 20;
    this.minDelayMs = opts.minDelayMs ?? 60;
    this.maxDelayMs = opts.maxDelayMs ?? 240;
    this.maxPackets = opts.maxPackets ?? 64;
    if (!Number.isFinite(this.frameMs) || this.frameMs <= 0 || this.frameMs > 60000) {
      throw new RangeError("frameMs must be a finite number in (0, 60000]");
    }
    if (
      !Number.isFinite(this.minDelayMs) ||
      !Number.isFinite(this.maxDelayMs) ||
      this.minDelayMs < 0 ||
      this.maxDelayMs < this.minDelayMs ||
      this.maxDelayMs > 60000
    ) {
      throw new RangeError("invalid delay range");
    }
    if (!Number.isInteger(this.maxPackets) || this.maxPackets < 1) {
      throw new RangeError("maxPackets must be a positive integer");
    }
    this.#now = opts.now ?? (() => performance.now());
    if (typeof this.#now !== "function") throw new TypeError("now must be a function");
    this.#targetDelayMs = this.minDelayMs;
    this.#counters = freshCounters();
  }

  get targetDelayMs() {
    return this.#targetDelayMs;
  }

  get jitterMs() {
    return this.#jitterMs;
  }

  get buffered() {
    return this.#buffer.size;
  }

  get started() {
    return this.#started;
  }

  #extend(seq) {
    const s = seq & 0xffff;
    if (this.#highestSeq === null) return s;
    let delta = (s - (this.#highestSeq & 0xffff)) & 0xffff;
    if (delta > 0x8000) delta -= 0x10000;
    return this.#highestSeq + delta;
  }

  push(seq, packet, arrivalMs = this.#now()) {
    if (!Number.isInteger(seq)) throw new RangeError("seq must be an integer");
    if (!Number.isFinite(arrivalMs)) {
      throw new RangeError("arrivalMs must be a finite number");
    }
    this.#counters.received++;
    const ext = this.#extend(seq);

    if (this.#nextSeq === null) {
      this.#nextSeq = ext;
      this.#highestSeq = ext;
      this.#firstArrivalAt = arrivalMs;
    } else if (ext - this.#nextSeq > this.maxPackets) {
      this.#buffer.clear();
      this.#nextSeq = ext;
      this.#highestSeq = ext;
      this.#started = false;
      this.#firstArrivalAt = arrivalMs;
      this.#prevTransit = null;
      this.#jitterMs = 0;
      this.#holdRun = 0;
      this.#counters.resyncs++;
      this.#buffer.set(ext, packet);
      this.#counters.accepted++;
      this.#adapt(ext, arrivalMs);
      return { accepted: true, reason: "resync" };
    }

    if (ext < this.#nextSeq) {
      this.#counters.late++;
      return { accepted: false, reason: "late" };
    }
    if (this.#buffer.has(ext)) {
      this.#counters.duplicates++;
      return { accepted: false, reason: "duplicate" };
    }
    if (ext > this.#highestSeq) this.#highestSeq = ext;
    if (this.#firstArrivalAt === null) this.#firstArrivalAt = arrivalMs;

    this.#buffer.set(ext, packet);
    this.#counters.accepted++;
    this.#adapt(ext, arrivalMs);
    this.#enforceCap();
    return { accepted: true, reason: "ok" };
  }

  #adapt(ext, arrivalMs) {
    const transit = arrivalMs - ext * this.frameMs;
    if (this.#prevTransit !== null) {
      const d = Math.abs(transit - this.#prevTransit);
      this.#jitterMs += (d - this.#jitterMs) / 16;
    }
    this.#prevTransit = transit;
    const wanted = this.minDelayMs + this.#jitterMs * 4;
    this.#targetDelayMs = Math.min(
      this.maxDelayMs,
      Math.max(this.minDelayMs, wanted),
    );
  }

  #enforceCap() {
    while (this.#buffer.size > this.maxPackets) {
      let oldest = Infinity;
      for (const key of this.#buffer.keys()) if (key < oldest) oldest = key;
      this.#buffer.delete(oldest);
      this.#counters.overflowDropped++;
      if (oldest === this.#nextSeq) this.#nextSeq++;
    }
  }

  pull(atMs = this.#now()) {
    if (!Number.isFinite(atMs)) throw new RangeError("atMs must be a finite number");
    if (this.#nextSeq === null) {
      return { packet: null, seq: null, missing: 0, gap: 0, waiting: true };
    }

    if (!this.#started) {
      const bufferedMs = this.#buffer.size * this.frameMs;
      const waitedMs =
        this.#firstArrivalAt === null ? 0 : atMs - this.#firstArrivalAt;
      if (bufferedMs < this.minDelayMs && waitedMs < this.#targetDelayMs) {
        return {
          packet: null,
          seq: this.#nextSeq & 0xffff,
          missing: 0,
          gap: 0,
          waiting: true,
        };
      }
      this.#started = true;
    }

    const span = this.#highestSeq - this.#nextSeq + 1;
    const maxSpanMs = this.#targetDelayMs + 2 * this.frameMs;
    if (span * this.frameMs > maxSpanMs && span > 1) {
      const keep = Math.max(1, Math.ceil(this.#targetDelayMs / this.frameMs));
      const skipTo = this.#highestSeq - keep + 1;
      if (skipTo > this.#nextSeq) {
        for (let s = this.#nextSeq; s < skipTo; s++) {
          if (this.#buffer.delete(s)) this.#counters.staleDropped++;
          else this.#counters.missing++;
        }
        this.#nextSeq = skipTo;
      }
    }

    const bufferedMs = this.#buffer.size * this.frameMs;
    if (
      this.#buffer.has(this.#nextSeq) &&
      this.#targetDelayMs > this.minDelayMs + this.frameMs &&
      bufferedMs < this.#targetDelayMs - this.frameMs &&
      this.#holdRun < Math.min(10000, Math.ceil(this.maxDelayMs / this.frameMs))
    ) {
      this.#holdRun++;
      this.#counters.delayInserted++;
      return {
        packet: null,
        seq: this.#nextSeq & 0xffff,
        missing: 0,
        gap: 0,
        waiting: true,
      };
    }
    this.#holdRun = 0;

    const slot = this.#nextSeq;
    this.#nextSeq++;
    if (this.#buffer.has(slot)) {
      const packet = this.#buffer.get(slot);
      this.#buffer.delete(slot);
      this.#counters.played++;
      return { packet, seq: slot & 0xffff, missing: 0, gap: 0, waiting: false };
    }

    this.#counters.missing++;
    let gap = 1;
    while (
      this.#nextSeq + gap - 1 <= this.#highestSeq &&
      !this.#buffer.has(this.#nextSeq + gap - 1)
    ) {
      gap++;
    }
    if (this.#buffer.size === 0) {
      this.#counters.underruns++;
      gap = Math.max(gap, 1);
    }
    return { packet: null, seq: slot & 0xffff, missing: 1, gap, waiting: false };
  }

  stats() {
    return {
      ...this.#counters,
      buffered: this.#buffer.size,
      jitterMs: this.#jitterMs,
      targetDelayMs: this.#targetDelayMs,
      started: this.#started,
    };
  }

  reset() {
    this.#buffer.clear();
    this.#nextSeq = null;
    this.#highestSeq = null;
    this.#started = false;
    this.#firstArrivalAt = null;
    this.#prevTransit = null;
    this.#jitterMs = 0;
    this.#targetDelayMs = this.minDelayMs;
    this.#holdRun = 0;
    this.#counters = freshCounters();
  }
}

function freshCounters() {
  return {
    received: 0,
    accepted: 0,
    played: 0,
    missing: 0,
    duplicates: 0,
    late: 0,
    overflowDropped: 0,
    staleDropped: 0,
    underruns: 0,
    delayInserted: 0,
    resyncs: 0,
  };
}
