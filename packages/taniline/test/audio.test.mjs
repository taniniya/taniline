// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import assert from "node:assert/strict";
import { test } from "node:test";

import { JitterBuffer } from "../src/audio/jitter-buffer.mjs";
import { Pacer } from "../src/audio/pacer.mjs";
import { PacketLossConcealer, estimatePitch } from "../src/audio/plc.mjs";
import { RingBuffer } from "../src/audio/ring-buffer.mjs";
import { CallStats } from "../src/audio/stats.mjs";

const pkt = (n) => new Uint8Array([n]);

function sineFrame(freq = 200, amplitude = 12000, samples = 960, phase = 0) {
  const frame = new Int16Array(samples);
  for (let i = 0; i < samples; i++) {
    frame[i] = Math.round(
      amplitude * Math.sin(phase + (2 * Math.PI * freq * i) / 48000),
    );
  }
  return frame;
}

function rms(frame) {
  let sum = 0;
  for (const v of frame) sum += v * v;
  return Math.sqrt(sum / frame.length);
}

test("ring buffer overwrites oldest and keeps order", () => {
  const rb = new RingBuffer(3);
  rb.push(1);
  rb.push(2);
  rb.push(3);
  rb.push(4);
  assert.equal(rb.size, 3);
  assert.deepEqual(rb.toArray(), [2, 3, 4]);
  assert.equal(rb.shift(), 2);
  assert.equal(rb.last(), 4);
  rb.push(5);
  assert.deepEqual(rb.toArray(), [3, 4, 5]);
});

test("ring buffer without overwrite rejects when full", () => {
  const rb = new RingBuffer(2, { overwrite: false });
  assert.equal(rb.push("a"), true);
  assert.equal(rb.push("b"), true);
  assert.equal(rb.push("c"), false);
  assert.deepEqual(rb.toArray(), ["a", "b"]);
});

test("jitter buffer waits for target delay, then plays in order", () => {
  let now = 0;
  const jb = new JitterBuffer({ now: () => now });
  jb.push(10, pkt(10), 0);
  jb.push(11, pkt(11), 20);
  let out = jb.pull(20);
  assert.equal(out.waiting, true);
  assert.equal(out.packet, null);
  jb.push(12, pkt(12), 40);
  out = jb.pull(40);
  assert.equal(out.waiting, false);
  assert.deepEqual([...out.packet], [10]);
  assert.equal(out.seq, 10);
  assert.deepEqual([...jb.pull(60).packet], [11]);
  assert.deepEqual([...jb.pull(80).packet], [12]);
});

test("jitter buffer absorbs reordering and duplicates", () => {
  const jb = new JitterBuffer({ now: () => 0 });
  jb.push(0, pkt(0), 0);
  jb.push(2, pkt(2), 20);
  assert.equal(jb.push(2, pkt(2), 25).reason, "duplicate");
  jb.push(1, pkt(1), 40);
  assert.deepEqual([...jb.pull(40).packet], [0]);
  assert.deepEqual([...jb.pull(60).packet], [1]);
  assert.deepEqual([...jb.pull(80).packet], [2]);
  assert.equal(jb.stats().duplicates, 1);
});

test("jitter buffer reports missing slot with gap length", () => {
  const jb = new JitterBuffer({ now: () => 0 });
  jb.push(0, pkt(0), 0);
  jb.push(3, pkt(3), 20);
  jb.push(4, pkt(4), 40);
  assert.deepEqual([...jb.pull(40).packet], [0]);
  const missing = jb.pull(60);
  assert.equal(missing.packet, null);
  assert.equal(missing.missing, 1);
  assert.equal(missing.gap, 2);
  assert.equal(missing.seq, 1);
  assert.equal(jb.pull(80).missing, 1);
  assert.deepEqual([...jb.pull(100).packet], [3]);
  assert.equal(jb.stats().missing, 2);
});

test("jitter buffer drops late packets after playout passed them", () => {
  const jb = new JitterBuffer({ now: () => 0 });
  jb.push(0, pkt(0), 0);
  jb.push(1, pkt(1), 20);
  jb.push(2, pkt(2), 40);
  jb.pull(40);
  jb.pull(60);
  jb.pull(80);
  assert.equal(jb.push(1, pkt(1), 200).reason, "late");
  assert.equal(jb.stats().late, 1);
});

test("jitter buffer handles sequence wraparound", () => {
  const jb = new JitterBuffer({ now: () => 0 });
  jb.push(65534, pkt(1), 0);
  jb.push(65535, pkt(2), 20);
  jb.push(0, pkt(3), 40);
  jb.push(1, pkt(4), 60);
  assert.equal(jb.pull(60).seq, 65534);
  assert.equal(jb.pull(80).seq, 65535);
  assert.equal(jb.pull(100).seq, 0);
  assert.equal(jb.pull(120).seq, 1);
});

test("jitter buffer adapts target delay within 60..240ms", () => {
  const jb = new JitterBuffer({ now: () => 0 });
  assert.equal(jb.targetDelayMs, 60);
  let arrival = 0;
  for (let seq = 0; seq < 60; seq++) {
    arrival += seq % 2 === 0 ? 5 : 90;
    jb.push(seq, pkt(seq & 0xff), arrival);
    assert.ok(jb.targetDelayMs >= 60 && jb.targetDelayMs <= 240);
  }
  assert.ok(jb.jitterMs > 5, `jitter ${jb.jitterMs}`);
  assert.ok(jb.targetDelayMs > 80, `target ${jb.targetDelayMs}`);
});

test("jitter buffer resyncs on a large sequence jump", () => {
  const jb = new JitterBuffer({ now: () => 0, maxPackets: 16 });
  jb.push(0, pkt(0), 0);
  const result = jb.push(5000, pkt(9), 20);
  assert.equal(result.reason, "resync");
  assert.equal(jb.stats().resyncs, 1);
  assert.equal(jb.buffered, 1);
});

test("jitter buffer inserts delay when jitter raises the target", () => {
  const jb = new JitterBuffer({ now: () => 0 });
  jb.push(0, pkt(0), 0);
  jb.push(1, pkt(1), 200);
  jb.push(2, pkt(2), 210);
  jb.push(3, pkt(3), 400);
  jb.push(4, pkt(4), 410);
  assert.ok(jb.targetDelayMs > 100, `target ${jb.targetDelayMs}`);
  const first = jb.pull(410);
  assert.equal(first.waiting, true);
  assert.equal(first.missing, 0);
  assert.equal(jb.stats().delayInserted, 1);
});

test("jitter buffer carries PCM frames as well as packets", () => {
  const jb = new JitterBuffer({ now: () => 0 });
  const frame = sineFrame();
  jb.push(0, frame, 0);
  jb.push(1, frame, 20);
  jb.push(2, frame, 40);
  assert.equal(jb.pull(40).packet, frame);
});

function fakeTimers() {
  let now = 0;
  let pending = null;
  return {
    now: () => now,
    setTimeoutFn: (fn, ms) => {
      pending = { fn, at: now + ms, delay: ms };
      return pending;
    },
    clearTimeoutFn: () => {
      pending = null;
    },
    advanceTo(t) {
      now = t;
      const p = pending;
      pending = null;
      p?.fn();
    },
    get pendingDelay() {
      return pending?.delay;
    },
    get pendingAt() {
      return pending?.at;
    },
  };
}

test("pacer corrects drift instead of chaining fixed delays", () => {
  const timers = fakeTimers();
  const ticks = [];
  const pacer = new Pacer({
    onTick: (t) => ticks.push(t),
    now: timers.now,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
  });
  pacer.start();
  assert.equal(timers.pendingDelay, 20);
  timers.advanceTo(25);
  assert.equal(ticks.length, 1);
  assert.equal(ticks[0].index, 1);
  assert.equal(ticks[0].latenessMs, 5);
  assert.equal(timers.pendingAt, 40);
  assert.equal(timers.pendingDelay, 15);
  timers.advanceTo(43);
  assert.equal(timers.pendingAt, 60);
  pacer.stop();
  assert.equal(pacer.stats().ticks, 2);
  assert.equal(pacer.stats().maxLatenessMs, 5);
  assert.equal(pacer.stats().avgLatenessMs, 4);
});

test("pacer skip policy drops missed slots without bursting", () => {
  const timers = fakeTimers();
  const ticks = [];
  const pacer = new Pacer({
    onTick: (t) => ticks.push(t),
    now: timers.now,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
  });
  pacer.start();
  timers.advanceTo(115);
  assert.equal(ticks.length, 1);
  assert.equal(ticks[0].index, 5);
  assert.equal(ticks[0].skipped, 4);
  assert.equal(timers.pendingAt, 120);
  assert.equal(pacer.stats().skipped, 4);
  pacer.stop();
});

test("pacer catchup policy bursts up to the cap then skips", () => {
  const timers = fakeTimers();
  const ticks = [];
  const pacer = new Pacer({
    onTick: (t) => ticks.push(t),
    latePolicy: "catchup",
    maxCatchup: 2,
    now: timers.now,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
  });
  pacer.start();
  timers.advanceTo(115);
  assert.deepEqual(
    ticks.map((t) => t.index),
    [1, 2, 5],
  );
  assert.equal(ticks[2].skipped, 2);
  assert.equal(timers.pendingAt, 120);
  pacer.stop();
});

test("pacer stop prevents further ticks", () => {
  const timers = fakeTimers();
  let count = 0;
  const pacer = new Pacer({
    onTick: () => count++,
    now: timers.now,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
  });
  pacer.start();
  pacer.stop();
  timers.advanceTo(1000);
  assert.equal(count, 0);
  assert.equal(pacer.running, false);
});

test("plc conceals a missing frame with similar energy", () => {
  const plc = new PacketLossConcealer();
  const frame = sineFrame(200, 12000);
  plc.process(frame);
  const concealed = plc.process(null);
  assert.equal(concealed.length, 960);
  assert.ok(rms(concealed) > rms(frame) * 0.4, `rms ${rms(concealed)}`);
  assert.ok(rms(concealed) < rms(frame) * 1.1);
  assert.equal(plc.stats().concealed, 1);
});

test("plc fades to silence over consecutive losses", () => {
  const plc = new PacketLossConcealer();
  plc.process(sineFrame(200, 12000));
  const levels = [];
  for (let i = 0; i < 14; i++) levels.push(rms(plc.process(null)));
  assert.ok(levels[0] > levels[4]);
  assert.ok(levels[4] > levels[9]);
  assert.equal(levels[13], 0);
  assert.equal(plc.stats().maxRun, 14);
});

test("plc does not mutate input and recovers after loss", () => {
  const plc = new PacketLossConcealer();
  const frame = sineFrame(200, 12000);
  const copy = Int16Array.from(frame);
  plc.process(frame);
  plc.process(null);
  plc.process(null);
  const recovered = plc.process(sineFrame(200, 12000, 960, 1.2));
  assert.deepEqual(frame, copy);
  assert.equal(recovered.length, 960);
  assert.equal(plc.missingRun, 0);
  let maxJump = 0;
  for (let i = 1; i < recovered.length; i++) {
    maxJump = Math.max(maxJump, Math.abs(recovered[i] - recovered[i - 1]));
  }
  assert.ok(maxJump < 4000, `maxJump ${maxJump}`);
});

test("plc with no history returns silence", () => {
  const plc = new PacketLossConcealer();
  assert.equal(rms(plc.process(null)), 0);
});

test("estimatePitch finds the period of a 200Hz tone", () => {
  const period = estimatePitch(sineFrame(200), 120, 480);
  assert.ok(Math.abs(period - 240) <= 2, `period ${period}`);
  assert.equal(estimatePitch(new Int16Array(960), 120, 480), 0);
});

test("stats tracks loss rate from sequence numbers", () => {
  const stats = new CallStats({ now: () => 0 });
  for (const seq of [0, 1, 2, 4, 5, 7]) {
    stats.recordReceived(seq, 100, seq * 20);
  }
  assert.equal(stats.expectedPackets, 8);
  assert.equal(stats.lostPackets, 2);
  assert.equal(stats.lossRate, 0.25);
  const dup = stats.recordReceived(7, 100, 200);
  assert.equal(dup.duplicate, true);
  assert.equal(stats.snapshot(200).totals.duplicates, 1);
});

test("stats handles sequence wraparound", () => {
  const stats = new CallStats({ now: () => 0 });
  stats.recordReceived(65535, 10, 0);
  stats.recordReceived(0, 10, 20);
  stats.recordReceived(2, 10, 40);
  assert.equal(stats.expectedPackets, 4);
  assert.equal(stats.lostPackets, 1);
});

test("stats computes RFC3550 jitter", () => {
  const stats = new CallStats({ now: () => 0 });
  stats.recordReceived(0, 10, 0, 0);
  stats.recordReceived(1, 10, 20, 20);
  assert.equal(stats.jitterMs, 0);
  stats.recordReceived(2, 10, 72, 40);
  assert.ok(Math.abs(stats.jitterMs - 32 / 16) < 1e-9);
});

test("stats estimates RTT from ping and pong", () => {
  let now = 1000;
  const stats = new CallStats({ now: () => now });
  stats.recordPing("a");
  now = 1060;
  assert.equal(stats.recordPong("a"), 60);
  assert.equal(stats.recordPong("unknown"), null);
  stats.recordPing("b", 2000);
  assert.equal(stats.recordPong("b", 2040), 40);
  const snap = stats.snapshot(3000);
  assert.equal(snap.rtt.samples, 2);
  assert.equal(snap.rtt.minMs, 40);
  assert.equal(snap.rtt.maxMs, 60);
  assert.ok(snap.rtt.ewmaMs > 40 && snap.rtt.ewmaMs < 60);
});

test("stats measures audio level in RMS, peak and dBFS", () => {
  const stats = new CallStats({ now: () => 0 });
  const level = stats.recordAudioLevel(sineFrame(200, 16384));
  assert.ok(Math.abs(level.peak - 0.5) < 0.01);
  assert.ok(Math.abs(level.rms - 0.5 / Math.SQRT2) < 0.01);
  assert.ok(Math.abs(level.dbfs - -9.03) < 0.1);
  assert.equal(stats.recordAudioLevel(new Int16Array(960)).dbfs, -Infinity);
});

test("stats snapshot aggregates the last completed second", () => {
  const stats = new CallStats({ now: () => 0 });
  for (let i = 0; i < 50; i++) {
    stats.recordSent(80, i * 20);
    stats.recordReceived(i, 80, i * 20);
  }
  stats.recordSent(80, 1000);
  const snap = stats.snapshot(1100);
  assert.equal(snap.lastSecond.second, 0);
  assert.equal(snap.lastSecond.sentPackets, 50);
  assert.equal(snap.lastSecond.receivedPackets, 50);
  assert.equal(snap.lastSecond.sentBytes, 4000);
  assert.equal(snap.totals.sentPackets, 51);
  assert.equal(snap.lossRate, 0);
});
