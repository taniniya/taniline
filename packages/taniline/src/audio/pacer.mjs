// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
export class Pacer {
  #timer = null;
  #running = false;
  #startAt = 0;
  #nextIndex = 0;
  #latenessSum = 0;
  #counters;
  #generation = 0;

  constructor(opts) {
    if (typeof opts?.onTick !== "function") {
      throw new TypeError("onTick is required");
    }
    this.onTick = opts.onTick;
    this.intervalMs = opts.intervalMs ?? 20;
    if (!Number.isFinite(this.intervalMs) || this.intervalMs <= 0) {
      throw new RangeError("intervalMs must be a finite number > 0");
    }
    this.latePolicy = opts.latePolicy ?? "skip";
    if (this.latePolicy !== "skip" && this.latePolicy !== "catchup") {
      throw new RangeError('latePolicy must be "skip" or "catchup"');
    }
    this.maxCatchup = opts.maxCatchup ?? 3;
    if (
      !Number.isInteger(this.maxCatchup) ||
      this.maxCatchup < 0 ||
      this.maxCatchup > 1000
    ) {
      throw new RangeError("maxCatchup must be an integer in [0, 1000]");
    }
    this.now = opts.now ?? (() => performance.now());
    this.setTimeoutFn =
      opts.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimeoutFn =
      opts.clearTimeoutFn ?? ((handle) => clearTimeout(handle));
    this.onError = opts.onError ?? (() => {});
    for (const name of ["now", "setTimeoutFn", "clearTimeoutFn", "onError"]) {
      if (typeof this[name] !== "function") {
        throw new TypeError(`${name} must be a function`);
      }
    }
    this.#counters = freshCounters();
  }

  get running() {
    return this.#running;
  }

  #nowChecked() {
    const value = this.now();
    if (!Number.isFinite(value)) throw new RangeError("now() must return a finite number");
    return value;
  }

  #reportError(err) {
    try {
      this.onError(err);
    } catch {}
  }

  start() {
    if (this.#running) return false;
    const startAt = this.#nowChecked();
    this.#generation++;
    this.#running = true;
    this.#startAt = startAt;
    this.#nextIndex = 1;
    try {
      this.#schedule(this.#generation);
    } catch (err) {
      this.#running = false;
      this.#timer = null;
      this.#generation++;
      throw err;
    }
    return true;
  }

  stop() {
    if (!this.#running) return false;
    this.#running = false;
    this.#generation++;
    const timer = this.#timer;
    this.#timer = null;
    if (timer !== null) this.clearTimeoutFn(timer);
    return true;
  }

  #schedule(generation) {
    const deadline = this.#startAt + this.#nextIndex * this.intervalMs;
    const delay = Math.min(2147483647, Math.max(0, deadline - this.#nowChecked()));
    this.#timer = this.setTimeoutFn(() => this.#fire(generation), delay);
    if (this.#timer && typeof this.#timer === "object" && "unref" in this.#timer) {
      this.#timer.unref();
    }
  }

  #fire(generation) {
    if (!this.#running || generation !== this.#generation) return;
    let actualAt;
    try {
      actualAt = this.#nowChecked();
    } catch (err) {
      this.#running = false;
      this.#timer = null;
      this.#generation++;
      this.#reportError(err);
      return;
    }
    const deadline = this.#startAt + this.#nextIndex * this.intervalMs;
    if (actualAt < deadline) {
      try {
        this.#schedule(generation);
      } catch (err) {
        this.#running = false;
        this.#timer = null;
        this.#generation++;
        this.#reportError(err);
      }
      return;
    }
    const dueIndex = Math.floor((actualAt - this.#startAt) / this.intervalMs);
    let index = this.#nextIndex;
    let skipped = 0;

    if (dueIndex > index) {
      const missed = dueIndex - index;
      if (this.latePolicy === "catchup") {
        const burst = Math.min(missed, this.maxCatchup);
        for (let i = 0; i < burst; i++) {
          this.#emit(index + i, actualAt, 0);
          if (!this.#running || generation !== this.#generation) return;
        }
        skipped = missed - burst;
        index = dueIndex;
      } else {
        skipped = missed;
        index = dueIndex;
      }
    }

    this.#emit(index, actualAt, skipped);
    if (!this.#running || generation !== this.#generation) return;
    this.#nextIndex = index + 1;
    try {
      this.#schedule(generation);
    } catch (err) {
      this.#running = false;
      this.#timer = null;
      this.#generation++;
      this.#reportError(err);
    }
  }

  #emit(index, actualAt, skipped) {
    const scheduledAt = this.#startAt + index * this.intervalMs;
    const latenessMs = Math.max(0, actualAt - scheduledAt);
    this.#counters.ticks++;
    this.#counters.skipped += skipped;
    this.#counters.lastLatenessMs = latenessMs;
    if (latenessMs > this.#counters.maxLatenessMs) {
      this.#counters.maxLatenessMs = latenessMs;
    }
    this.#latenessSum += latenessMs;
    try {
      const result = this.onTick({
        index,
        scheduledAt,
        actualAt,
        latenessMs,
        skipped,
      });
      if (result && typeof result.catch === "function") {
        result.catch((err) => this.#reportError(err));
      }
    } catch (err) {
      this.#reportError(err);
    }
  }

  stats() {
    return {
      ...this.#counters,
      avgLatenessMs:
        this.#counters.ticks === 0
          ? 0
          : this.#latenessSum / this.#counters.ticks,
      running: this.#running,
    };
  }

  resetStats() {
    this.#counters = freshCounters();
    this.#latenessSum = 0;
  }
}

function freshCounters() {
  return { ticks: 0, skipped: 0, maxLatenessMs: 0, lastLatenessMs: 0 };
}
