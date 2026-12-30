// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
function checkUint(value, bits, name) {
  if (!Number.isInteger(value) || value < 0 || value >= 2 ** bits) {
    throw new RangeError(`${name} must be an integer in [0, 2^${bits})`);
  }
  return value;
}

function asBytes(value, name) {
  if (value === undefined) return new Uint8Array(0);
  if (value instanceof Uint8Array) return value;
  throw new TypeError(`${name} must be a Uint8Array`);
}

function checkDelta(delta) {
  if (!Number.isSafeInteger(delta)) {
    throw new RangeError("delta must be a safe integer");
  }
}

export function sequenceDiff(a, b) {
  checkUint(a, 16, "a");
  checkUint(b, 16, "b");
  const d = (a - b) & 0xffff;
  return d > 0x8000 ? d - 0x10000 : d;
}

export function sequenceAdd(seq, delta) {
  checkUint(seq, 16, "seq");
  checkDelta(delta);
  return (seq + delta) & 0xffff;
}

export function timestampAdd(timestamp, delta) {
  checkUint(timestamp, 32, "timestamp");
  checkDelta(delta);
  return (timestamp + delta) >>> 0;
}

export function extendSequence(seq, referenceExtended) {
  checkUint(seq, 16, "seq");
  if (!Number.isSafeInteger(referenceExtended)) {
    throw new RangeError("referenceExtended must be a safe integer");
  }
  const base = Math.floor(referenceExtended / 0x10000) * 0x10000;
  let ext = base + seq;
  if (ext - referenceExtended > 0x8000) ext -= 0x10000;
  else if (referenceExtended - ext > 0x8000) ext += 0x10000;
  return ext;
}

export function buildRtp(opts) {
  if (!opts || typeof opts !== "object") throw new TypeError("opts must be an object");
  const {
    payloadType,
    marker = false,
    sequenceNumber,
    timestamp,
    ssrc,
    csrc = [],
    extension = null,
    payload = new Uint8Array(0),
    padding = 0,
  } = opts;
  checkUint(payloadType, 7, "payloadType");
  checkUint(sequenceNumber, 16, "sequenceNumber");
  checkUint(timestamp, 32, "timestamp");
  checkUint(ssrc, 32, "ssrc");
  if (!Array.isArray(csrc) || csrc.length > 15) {
    throw new RangeError("csrc must be an array of at most 15 entries");
  }
  for (const c of csrc) checkUint(c, 32, "csrc entry");
  const body = asBytes(payload, "payload");
  checkUint(padding, 8, "padding");
  let extData = null;
  if (extension !== null) {
    if (typeof extension !== "object") {
      throw new TypeError("extension must be an object or null");
    }
    checkUint(extension.profile, 16, "extension.profile");
    extData = asBytes(extension.data, "extension.data");
    if (extData.length % 4 !== 0) {
      throw new RangeError("extension.data length must be a multiple of 4");
    }
    if (extData.length / 4 > 0xffff) {
      throw new RangeError("extension.data too large");
    }
  }
  const headerLength =
    12 + csrc.length * 4 + (extData ? 4 + extData.length : 0);
  const out = new Uint8Array(headerLength + body.length + padding);
  const view = new DataView(out.buffer);
  out[0] =
    0x80 |
    (padding > 0 ? 0x20 : 0) |
    (extData ? 0x10 : 0) |
    csrc.length;
  out[1] = (marker ? 0x80 : 0) | payloadType;
  view.setUint16(2, sequenceNumber);
  view.setUint32(4, timestamp);
  view.setUint32(8, ssrc);
  let offset = 12;
  for (const c of csrc) {
    view.setUint32(offset, c);
    offset += 4;
  }
  if (extData) {
    view.setUint16(offset, extension.profile);
    view.setUint16(offset + 2, extData.length / 4);
    out.set(extData, offset + 4);
    offset += 4 + extData.length;
  }
  out.set(body, offset);
  if (padding > 0) out[out.length - 1] = padding;
  return out;
}

export function parseRtp(packet) {
  if (!(packet instanceof Uint8Array)) {
    throw new TypeError("packet must be a Uint8Array");
  }
  const buf = packet;
  if (buf.length < 12) throw new RangeError("RTP packet too short");
  const version = buf[0] >> 6;
  if (version !== 2) throw new RangeError(`unsupported RTP version ${version}`);
  const hasPadding = (buf[0] & 0x20) !== 0;
  const hasExtension = (buf[0] & 0x10) !== 0;
  const csrcCount = buf[0] & 0x0f;
  const marker = (buf[1] & 0x80) !== 0;
  const payloadType = buf[1] & 0x7f;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const sequenceNumber = view.getUint16(2);
  const timestamp = view.getUint32(4);
  const ssrc = view.getUint32(8);
  let offset = 12;
  if (buf.length < offset + csrcCount * 4) {
    throw new RangeError("RTP packet truncated in CSRC list");
  }
  const csrc = [];
  for (let i = 0; i < csrcCount; i++) {
    csrc.push(view.getUint32(offset));
    offset += 4;
  }
  let extension = null;
  if (hasExtension) {
    if (buf.length < offset + 4) {
      throw new RangeError("RTP packet truncated in extension header");
    }
    const profile = view.getUint16(offset);
    const words = view.getUint16(offset + 2);
    const dataStart = offset + 4;
    const dataEnd = dataStart + words * 4;
    if (buf.length < dataEnd) {
      throw new RangeError("RTP packet truncated in extension data");
    }
    extension = { profile, data: buf.subarray(dataStart, dataEnd) };
    offset = dataEnd;
  }
  let paddingLength = 0;
  let payloadEnd = buf.length;
  if (hasPadding) {
    paddingLength = buf[buf.length - 1];
    if (paddingLength === 0 || paddingLength > buf.length - offset) {
      throw new RangeError("invalid RTP padding length");
    }
    payloadEnd -= paddingLength;
  }
  return {
    version,
    padding: hasPadding,
    paddingLength,
    extension,
    marker,
    payloadType,
    sequenceNumber,
    timestamp,
    ssrc,
    csrc,
    headerLength: offset,
    payload: buf.subarray(offset, payloadEnd),
  };
}
