// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import { createCipheriv, createHmac, timingSafeEqual } from "node:crypto";
import { parseRtp } from "./rtp.mjs";

export class SrtpAuthError extends Error {
  constructor(message = "SRTP authentication failed") {
    super(message);
    this.name = "SrtpAuthError";
  }
}

export class SrtpReplayError extends Error {
  constructor(message = "SRTP replay detected") {
    super(message);
    this.name = "SrtpReplayError";
  }
}

function checkBytes(value, length, name) {
  if (!(value instanceof Uint8Array)) {
    throw new TypeError(`${name} must be a ${length}-byte Uint8Array`);
  }
  if (value.length !== length) {
    throw new RangeError(`${name} must be a ${length}-byte Uint8Array`);
  }
  return value;
}

function capStateMap(map) {
  while (map.size > 4096) map.delete(map.keys().next().value);
}

export function aesCmKeystream(key, iv, length) {
  checkBytes(key, 16, "key");
  checkBytes(iv, 16, "iv");
  if (!Number.isInteger(length) || length < 0 || length > 16777216) {
    throw new RangeError("length must be an integer in [0, 16777216]");
  }
  const cipher = createCipheriv("aes-128-ctr", key, iv);
  return new Uint8Array(
    Buffer.concat([cipher.update(Buffer.alloc(length)), cipher.final()]),
  );
}

function aesCmCrypt(key, iv, data) {
  const cipher = createCipheriv("aes-128-ctr", key, iv);
  return new Uint8Array(
    Buffer.concat([cipher.update(data), cipher.final()]),
  );
}

function prf(masterKey, masterSalt, label, length) {
  const x = new Uint8Array(16);
  x.set(masterSalt);
  x[7] ^= label;
  return aesCmKeystream(masterKey, x, length);
}

export function deriveSessionKeys(masterKey, masterSalt, opts = {}) {
  checkBytes(masterKey, 16, "masterKey");
  checkBytes(masterSalt, 14, "masterSalt");
  if (opts === null) opts = {};
  if (typeof opts !== "object") throw new TypeError("opts must be an object");
  const authKeyLength = opts.authKeyLength ?? 20;
  if (
    !Number.isInteger(authKeyLength) ||
    authKeyLength < 1 ||
    authKeyLength > 1024
  ) {
    throw new RangeError("authKeyLength must be an integer in [1, 1024]");
  }
  const set = (base) => ({
    key: prf(masterKey, masterSalt, base, 16),
    authKey: prf(masterKey, masterSalt, base + 1, authKeyLength),
    salt: prf(masterKey, masterSalt, base + 2, 14),
  });
  return { rtp: set(0x00), rtcp: set(0x03) };
}

function packetIv(salt, ssrc, index) {
  const iv = new Uint8Array(16);
  iv.set(salt);
  const view = new DataView(iv.buffer);
  view.setUint32(4, view.getUint32(4) ^ ssrc);
  let rest = BigInt(index);
  for (let i = 13; i >= 8; i--) {
    iv[i] ^= Number(rest & 0xffn);
    rest >>= 8n;
  }
  return iv;
}

function authTag(authKey, parts, tagLength) {
  const mac = createHmac("sha1", authKey);
  for (const part of parts) mac.update(part);
  return new Uint8Array(mac.digest().subarray(0, tagLength));
}

function estimateIndex(seq, roc, sL) {
  let v;
  if (sL < 0x8000) v = seq - sL > 0x8000 ? roc - 1 : roc;
  else v = sL - 0x8000 > seq ? roc + 1 : roc;
  if (v < 0) throw new SrtpAuthError("packet index underflows ROC");
  return v * 0x10000 + seq;
}

function parseSrtpHeader(packet, bodyLength) {
  if ((packet[0] >> 6) !== 2) throw new RangeError("unsupported RTP version");
  const view = new DataView(packet.buffer, packet.byteOffset, bodyLength);
  let headerLength = 12 + (packet[0] & 0x0f) * 4;
  if (bodyLength < headerLength) throw new RangeError("SRTP packet truncated");
  if (packet[0] & 0x10) {
    if (bodyLength < headerLength + 4) {
      throw new RangeError("SRTP packet truncated in extension");
    }
    headerLength += 4 + view.getUint16(headerLength + 2) * 4;
    if (bodyLength < headerLength) {
      throw new RangeError("SRTP packet truncated in extension data");
    }
  }
  return {
    headerLength,
    sequenceNumber: view.getUint16(2),
    ssrc: view.getUint32(8),
  };
}

class ReplayWindow {
  constructor(size) {
    this.size = size;
    this.mask = (1n << BigInt(size)) - 1n;
    this.highest = -1;
    this.bitmap = 0n;
  }

  check(index) {
    if (this.highest < 0) return;
    const diff = index - this.highest;
    if (diff > 0) return;
    if (diff <= -this.size) {
      throw new SrtpReplayError("packet older than replay window");
    }
    if ((this.bitmap >> BigInt(-diff)) & 1n) {
      throw new SrtpReplayError();
    }
  }

  update(index) {
    if (this.highest < 0 || index > this.highest) {
      const shift = this.highest < 0 ? this.size : index - this.highest;
      this.bitmap =
        shift >= this.size
          ? 1n
          : ((this.bitmap << BigInt(shift)) | 1n) & this.mask;
      this.highest = index;
    } else {
      this.bitmap |= 1n << BigInt(this.highest - index);
    }
  }
}

export class SrtpContext {
  constructor(opts) {
    if (!opts || typeof opts !== "object") throw new TypeError("opts must be an object");
    const keys = deriveSessionKeys(opts.masterKey, opts.masterSalt);
    this.rtpKeys = keys.rtp;
    this.rtcpKeys = keys.rtcp;
    this.authTagLength = opts.authTagLength ?? 10;
    if (
      !Number.isInteger(this.authTagLength) ||
      this.authTagLength < 4 ||
      this.authTagLength > 20
    ) {
      throw new RangeError("authTagLength must be an integer in [4, 20]");
    }
    this.replayWindowSize = opts.replayWindow ?? 64;
    if (
      !Number.isInteger(this.replayWindowSize) ||
      this.replayWindowSize < 1 ||
      this.replayWindowSize > 1024
    ) {
      throw new RangeError("replayWindow must be an integer in [1, 1024]");
    }
    this.initialRoc = opts.initialRoc ?? 0;
    if (
      !Number.isInteger(this.initialRoc) ||
      this.initialRoc < 0 ||
      this.initialRoc > 0xffffffff
    ) {
      throw new RangeError("initialRoc must be an integer in [0, 4294967295]");
    }
    this.encrypt = opts.encrypt ?? true;
    if (typeof this.encrypt !== "boolean") {
      throw new TypeError("encrypt must be a boolean");
    }
    this.sendState = new Map();
    this.recvState = new Map();
    this.rtcpSendIndex = new Map();
    this.rtcpRecvWindow = new Map();
  }

  #senderIndex(ssrc, seq) {
    let st = this.sendState.get(ssrc);
    if (!st) {
      st = { roc: this.initialRoc, sL: seq };
      this.sendState.set(ssrc, st);
      capStateMap(this.sendState);
      return this.initialRoc * 0x10000 + seq;
    }
    const index = estimateIndex(seq, st.roc, st.sL);
    if (index >= 0x1000000000000) throw new RangeError("SRTP index exhausted");
    if (index > st.roc * 0x10000 + st.sL) {
      st.roc = Math.floor(index / 0x10000);
      st.sL = seq;
    }
    return index;
  }

  protect(packet) {
    const parsed = parseRtp(packet);
    const index = this.#senderIndex(parsed.ssrc, parsed.sequenceNumber);
    const roc = Math.floor(index / 0x10000);
    const out = new Uint8Array(packet.length + this.authTagLength);
    out.set(packet.subarray(0, parsed.headerLength));
    const payload = packet.subarray(parsed.headerLength);
    const body = this.encrypt
      ? aesCmCrypt(
          this.rtpKeys.key,
          packetIv(this.rtpKeys.salt, parsed.ssrc, index),
          payload,
        )
      : payload;
    out.set(body, parsed.headerLength);
    const rocBytes = new Uint8Array(4);
    new DataView(rocBytes.buffer).setUint32(0, roc);
    out.set(
      authTag(
        this.rtpKeys.authKey,
        [out.subarray(0, packet.length), rocBytes],
        this.authTagLength,
      ),
      packet.length,
    );
    return out;
  }

  unprotect(packet) {
    if (!(packet instanceof Uint8Array)) {
      throw new TypeError("packet must be a Uint8Array");
    }
    if (packet.length < 12 + this.authTagLength) {
      throw new RangeError("SRTP packet too short");
    }
    const bodyLength = packet.length - this.authTagLength;
    const parsed = parseSrtpHeader(packet, bodyLength);
    let st = this.recvState.get(parsed.ssrc);
    const index =
      st && st.initialized
        ? estimateIndex(parsed.sequenceNumber, st.roc, st.sL)
        : this.initialRoc * 0x10000 + parsed.sequenceNumber;
    if (index >= 0x1000000000000) {
      throw new SrtpAuthError("packet index exceeds ROC range");
    }
    const roc = Math.floor(index / 0x10000);
    const rocBytes = new Uint8Array(4);
    new DataView(rocBytes.buffer).setUint32(0, roc);
    const expected = authTag(
      this.rtpKeys.authKey,
      [packet.subarray(0, bodyLength), rocBytes],
      this.authTagLength,
    );
    const actual = packet.subarray(bodyLength);
    if (!timingSafeEqual(expected, actual)) throw new SrtpAuthError();
    if (!st) {
      st = {
        roc: this.initialRoc,
        sL: parsed.sequenceNumber,
        window: new ReplayWindow(this.replayWindowSize),
        initialized: false,
      };
      this.recvState.set(parsed.ssrc, st);
      capStateMap(this.recvState);
    }
    st.window.check(index);
    st.window.update(index);
    if (!st.initialized || index > st.roc * 0x10000 + st.sL) {
      st.roc = roc;
      st.sL = parsed.sequenceNumber;
    }
    st.initialized = true;
    const out = new Uint8Array(bodyLength);
    out.set(packet.subarray(0, parsed.headerLength));
    const payload = packet.subarray(parsed.headerLength, bodyLength);
    out.set(
      this.encrypt
        ? aesCmCrypt(
            this.rtpKeys.key,
            packetIv(this.rtpKeys.salt, parsed.ssrc, index),
            payload,
          )
        : payload,
      parsed.headerLength,
    );
    return out;
  }

  protectRtcp(packet) {
    if (!(packet instanceof Uint8Array)) {
      throw new TypeError("packet must be a Uint8Array");
    }
    if (packet.length < 8) {
      throw new RangeError("RTCP packet must be at least 8 bytes");
    }
    const ssrc = new DataView(
      packet.buffer,
      packet.byteOffset,
      packet.byteLength,
    ).getUint32(4);
    const index = (this.rtcpSendIndex.get(ssrc) ?? 0) + 1;
    if (index >= 0x80000000) throw new RangeError("SRTCP index exhausted");
    this.rtcpSendIndex.set(ssrc, index);
    capStateMap(this.rtcpSendIndex);
    const trailerLength = 4 + this.authTagLength;
    const out = new Uint8Array(packet.length + trailerLength);
    out.set(packet.subarray(0, 8));
    const payload = packet.subarray(8);
    out.set(
      this.encrypt
        ? aesCmCrypt(
            this.rtcpKeys.key,
            packetIv(this.rtcpKeys.salt, ssrc, index),
            payload,
          )
        : payload,
      8,
    );
    new DataView(out.buffer).setUint32(
      packet.length,
      (this.encrypt ? 0x80000000 : 0) | index,
    );
    out.set(
      authTag(
        this.rtcpKeys.authKey,
        [out.subarray(0, packet.length + 4)],
        this.authTagLength,
      ),
      packet.length + 4,
    );
    return out;
  }

  unprotectRtcp(packet) {
    if (!(packet instanceof Uint8Array)) {
      throw new TypeError("packet must be a Uint8Array");
    }
    const trailerLength = 4 + this.authTagLength;
    if (packet.length < 8 + trailerLength) {
      throw new RangeError("SRTCP packet too short");
    }
    const bodyLength = packet.length - trailerLength;
    const view = new DataView(
      packet.buffer,
      packet.byteOffset,
      packet.byteLength,
    );
    const ssrc = view.getUint32(4);
    const word = view.getUint32(bodyLength);
    const encrypted = (word & 0x80000000) !== 0;
    const index = word & 0x7fffffff;
    const expected = authTag(
      this.rtcpKeys.authKey,
      [packet.subarray(0, bodyLength + 4)],
      this.authTagLength,
    );
    if (!timingSafeEqual(expected, packet.subarray(bodyLength + 4))) {
      throw new SrtpAuthError("SRTCP authentication failed");
    }
    let window = this.rtcpRecvWindow.get(ssrc);
    if (!window) {
      window = new ReplayWindow(this.replayWindowSize);
      this.rtcpRecvWindow.set(ssrc, window);
      capStateMap(this.rtcpRecvWindow);
    }
    window.check(index);
    window.update(index);
    const out = new Uint8Array(bodyLength);
    out.set(packet.subarray(0, 8));
    const payload = packet.subarray(8, bodyLength);
    out.set(
      encrypted
        ? aesCmCrypt(
            this.rtcpKeys.key,
            packetIv(this.rtcpKeys.salt, ssrc, index),
            payload,
          )
        : payload,
      8,
    );
    return out;
  }
}
