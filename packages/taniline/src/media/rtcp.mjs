// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import { extendSequence } from "./rtp.mjs";

export const RTCP_SR = 200;
export const RTCP_RR = 201;
export const RTCP_BYE = 203;

function checkUint(value, bits, name) {
  if (!Number.isInteger(value) || value < 0 || value >= 2 ** bits) {
    throw new RangeError(`${name} must be an integer in [0, 2^${bits})`);
  }
  return value;
}

function checkOpts(opts) {
  if (!opts || typeof opts !== "object") throw new TypeError("opts must be an object");
}

export function ntpFromUnixMs(ms) {
  if (!Number.isFinite(ms)) throw new RangeError("ms must be a finite number");
  const seconds = Math.floor(ms / 1000) + 2208988800;
  const fraction = Math.floor(((ms % 1000) / 1000) * 2 ** 32);
  return { seconds: seconds >>> 0, fraction: fraction >>> 0 };
}

export function ntpMiddle32(ntp) {
  if (!ntp || typeof ntp !== "object") throw new TypeError("ntp must be an object");
  const seconds = checkUint(ntp.seconds, 32, "ntp.seconds");
  const fraction = checkUint(ntp.fraction, 32, "ntp.fraction");
  return (((seconds & 0xffff) << 16) | (fraction >>> 16)) >>> 0;
}

function writeReportBlock(view, offset, report) {
  if (!report || typeof report !== "object") {
    throw new TypeError("report must be an object");
  }
  checkUint(report.ssrc, 32, "report.ssrc");
  const fractionLost = report.fractionLost ?? 0;
  checkUint(fractionLost, 8, "report.fractionLost");
  const cumulativeLost = report.cumulativeLost ?? 0;
  if (
    !Number.isInteger(cumulativeLost) ||
    cumulativeLost < -0x800000 ||
    cumulativeLost > 0x7fffff
  ) {
    throw new RangeError("report.cumulativeLost must fit in signed 24 bits");
  }
  view.setUint32(offset, report.ssrc);
  view.setUint32(
    offset + 4,
    ((fractionLost << 24) | (cumulativeLost & 0xffffff)) >>> 0,
  );
  view.setUint32(offset + 8, checkUint(report.extendedHighestSeq ?? 0, 32, "report.extendedHighestSeq"));
  view.setUint32(offset + 12, checkUint(report.jitter ?? 0, 32, "report.jitter"));
  view.setUint32(offset + 16, checkUint(report.lsr ?? 0, 32, "report.lsr"));
  view.setUint32(offset + 20, checkUint(report.dlsr ?? 0, 32, "report.dlsr"));
}

function header(out, count, type, lengthWords) {
  out[0] = 0x80 | count;
  out[1] = type;
  new DataView(out.buffer).setUint16(2, lengthWords);
}

function checkReports(reports) {
  if (!Array.isArray(reports) || reports.length > 31) {
    throw new RangeError("reports must be an array of at most 31 entries");
  }
  return reports;
}

export function buildSenderReport(opts) {
  checkOpts(opts);
  const reports = checkReports(opts.reports ?? []);
  checkUint(opts.ssrc, 32, "ssrc");
  const ntp = opts.ntpTimestamp ?? ntpFromUnixMs(Date.now());
  if (typeof ntp !== "object") throw new TypeError("ntpTimestamp must be an object");
  const length = 28 + reports.length * 24;
  const out = new Uint8Array(length);
  const view = new DataView(out.buffer);
  header(out, reports.length, RTCP_SR, length / 4 - 1);
  view.setUint32(4, opts.ssrc);
  view.setUint32(8, checkUint(ntp.seconds, 32, "ntpTimestamp.seconds"));
  view.setUint32(12, checkUint(ntp.fraction, 32, "ntpTimestamp.fraction"));
  view.setUint32(16, checkUint(opts.rtpTimestamp ?? 0, 32, "rtpTimestamp"));
  view.setUint32(20, checkUint(opts.packetCount ?? 0, 32, "packetCount"));
  view.setUint32(24, checkUint(opts.octetCount ?? 0, 32, "octetCount"));
  reports.forEach((r, i) => writeReportBlock(view, 28 + i * 24, r));
  return out;
}

export function buildReceiverReport(opts) {
  checkOpts(opts);
  const reports = checkReports(opts.reports ?? []);
  checkUint(opts.ssrc, 32, "ssrc");
  const length = 8 + reports.length * 24;
  const out = new Uint8Array(length);
  const view = new DataView(out.buffer);
  header(out, reports.length, RTCP_RR, length / 4 - 1);
  view.setUint32(4, opts.ssrc);
  reports.forEach((r, i) => writeReportBlock(view, 8 + i * 24, r));
  return out;
}

export function buildBye(opts) {
  checkOpts(opts);
  const ssrcs = opts.ssrcs ?? (opts.ssrc !== undefined ? [opts.ssrc] : []);
  if (!Array.isArray(ssrcs) || ssrcs.length < 1 || ssrcs.length > 31) {
    throw new RangeError("ssrcs must contain 1..31 entries");
  }
  for (const s of ssrcs) checkUint(s, 32, "ssrc");
  const hasReason = opts.reason !== undefined && opts.reason !== null;
  if (hasReason && typeof opts.reason !== "string") {
    throw new TypeError("reason must be a string");
  }
  const reasonBytes = hasReason
    ? new TextEncoder().encode(opts.reason)
    : new Uint8Array(0);
  if (reasonBytes.length > 255) throw new RangeError("reason too long");
  const reasonField = hasReason
    ? Math.ceil((1 + reasonBytes.length) / 4) * 4
    : 0;
  const length = 4 + ssrcs.length * 4 + reasonField;
  const out = new Uint8Array(length);
  const view = new DataView(out.buffer);
  header(out, ssrcs.length, RTCP_BYE, length / 4 - 1);
  ssrcs.forEach((s, i) => view.setUint32(4 + i * 4, s));
  if (hasReason) {
    const at = 4 + ssrcs.length * 4;
    out[at] = reasonBytes.length;
    out.set(reasonBytes, at + 1);
  }
  return out;
}

function readReportBlock(view, offset) {
  const word = view.getUint32(offset + 4);
  let cumulativeLost = word & 0xffffff;
  if (cumulativeLost & 0x800000) cumulativeLost -= 0x1000000;
  return {
    ssrc: view.getUint32(offset),
    fractionLost: word >>> 24,
    cumulativeLost,
    extendedHighestSeq: view.getUint32(offset + 8),
    jitter: view.getUint32(offset + 12),
    lsr: view.getUint32(offset + 16),
    dlsr: view.getUint32(offset + 20),
  };
}

export function parseRtcp(packet) {
  if (!(packet instanceof Uint8Array)) {
    throw new TypeError("packet must be a Uint8Array");
  }
  const packets = [];
  let offset = 0;
  while (offset < packet.length) {
    if (packet.length - offset < 4) throw new RangeError("RTCP packet truncated");
    const view = new DataView(
      packet.buffer,
      packet.byteOffset + offset,
      packet.byteLength - offset,
    );
    const version = packet[offset] >> 6;
    if (version !== 2) throw new RangeError(`unsupported RTCP version ${version}`);
    const padding = (packet[offset] & 0x20) !== 0;
    const count = packet[offset] & 0x1f;
    const type = packet[offset + 1];
    const length = (view.getUint16(2) + 1) * 4;
    if (length > packet.length - offset) {
      throw new RangeError("RTCP packet length exceeds buffer");
    }
    let contentLength = length;
    if (padding) {
      const pad = packet[offset + length - 1];
      if (pad === 0 || pad > length - 4) {
        throw new RangeError("invalid RTCP padding length");
      }
      contentLength -= pad;
    }
    const raw = packet.subarray(offset, offset + contentLength);
    const base = { version, padding, count, type, length, raw };
    if (type === RTCP_SR) {
      if (contentLength < 28 + count * 24) throw new RangeError("SR truncated");
      packets.push({
        ...base,
        ssrc: view.getUint32(4),
        ntpTimestamp: {
          seconds: view.getUint32(8),
          fraction: view.getUint32(12),
        },
        rtpTimestamp: view.getUint32(16),
        packetCount: view.getUint32(20),
        octetCount: view.getUint32(24),
        reports: Array.from({ length: count }, (_, i) =>
          readReportBlock(view, 28 + i * 24),
        ),
      });
    } else if (type === RTCP_RR) {
      if (contentLength < 8 + count * 24) throw new RangeError("RR truncated");
      packets.push({
        ...base,
        ssrc: view.getUint32(4),
        reports: Array.from({ length: count }, (_, i) =>
          readReportBlock(view, 8 + i * 24),
        ),
      });
    } else if (type === RTCP_BYE) {
      if (contentLength < 4 + count * 4) throw new RangeError("BYE truncated");
      const ssrcs = Array.from({ length: count }, (_, i) =>
        view.getUint32(4 + i * 4),
      );
      let reason;
      const reasonAt = 4 + count * 4;
      if (contentLength > reasonAt) {
        const reasonLength = packet[offset + reasonAt];
        if (reasonAt + 1 + reasonLength > contentLength) {
          throw new RangeError("BYE reason truncated");
        }
        reason = new TextDecoder().decode(
          packet.subarray(offset + reasonAt + 1, offset + reasonAt + 1 + reasonLength),
        );
      }
      packets.push({ ...base, ssrcs, reason });
    } else {
      packets.push(base);
    }
    offset += length;
  }
  return packets;
}

export class ReceptionStats {
  constructor(ssrc, clockRate = 48000) {
    this.ssrc = checkUint(ssrc, 32, "ssrc");
    if (!Number.isFinite(clockRate) || clockRate <= 0) {
      throw new RangeError("clockRate must be a finite number > 0");
    }
    this.clockRate = clockRate;
    this.baseSeq = null;
    this.highestSeq = 0;
    this.received = 0;
    this.expectedPrior = 0;
    this.receivedPrior = 0;
    this.jitter = 0;
    this.prevTransit = null;
    this.lsr = 0;
    this.lsrArrivalMs = null;
  }

  update(seq, rtpTimestamp, arrivalMs) {
    if (!Number.isSafeInteger(seq) || seq < 0) {
      throw new RangeError("seq must be a non-negative safe integer");
    }
    checkUint(rtpTimestamp, 32, "rtpTimestamp");
    if (!Number.isFinite(arrivalMs)) {
      throw new RangeError("arrivalMs must be a finite number");
    }
    const ext =
      this.baseSeq === null || seq > 0xffff
        ? seq
        : extendSequence(seq, this.highestSeq);
    if (this.baseSeq === null) {
      this.baseSeq = ext;
      this.highestSeq = ext;
    } else {
      if (ext > this.highestSeq) this.highestSeq = ext;
      if (ext < this.baseSeq) this.baseSeq = ext;
    }
    this.received++;
    const arrivalUnits = (arrivalMs / 1000) * this.clockRate;
    if (this.prevTransit !== null) {
      let tsDiff = (rtpTimestamp - this.prevRtpTimestamp) >>> 0;
      if (tsDiff > 0x80000000) tsDiff -= 0x100000000;
      const d = Math.abs(arrivalUnits - this.prevTransit - tsDiff);
      this.jitter += (d - this.jitter) / 16;
    }
    this.prevTransit = arrivalUnits;
    this.prevRtpTimestamp = rtpTimestamp;
  }

  noteSenderReport(lsr, arrivalMs) {
    this.lsr = checkUint(lsr, 32, "lsr");
    if (!Number.isFinite(arrivalMs)) {
      throw new RangeError("arrivalMs must be a finite number");
    }
    this.lsrArrivalMs = arrivalMs;
  }

  reportBlock(nowMs = Date.now()) {
    if (!Number.isFinite(nowMs)) throw new RangeError("nowMs must be a finite number");
    const expected =
      this.baseSeq === null ? 0 : this.highestSeq - this.baseSeq + 1;
    const expectedInterval = expected - this.expectedPrior;
    const receivedInterval = this.received - this.receivedPrior;
    const lostInterval = expectedInterval - receivedInterval;
    this.expectedPrior = expected;
    this.receivedPrior = this.received;
    const fractionLost =
      expectedInterval === 0 || lostInterval <= 0
        ? 0
        : Math.min(255, Math.floor((lostInterval * 256) / expectedInterval));
    const cumulativeLost = Math.max(
      -0x800000,
      Math.min(0x7fffff, expected - this.received),
    );
    const dlsr =
      this.lsrArrivalMs === null
        ? 0
        : Math.min(
            0xffffffff,
            Math.max(0, Math.floor(((nowMs - this.lsrArrivalMs) / 1000) * 65536)),
          );
    return {
      ssrc: this.ssrc,
      fractionLost,
      cumulativeLost,
      extendedHighestSeq: this.highestSeq >>> 0,
      jitter: Math.min(0xffffffff, Math.max(0, Math.round(this.jitter))),
      lsr: this.lsr,
      dlsr,
    };
  }
}
