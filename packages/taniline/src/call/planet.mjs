// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createSocket } from "node:dgram";
import {
  PROTOCOL_CONSTANTS,
  decodeCassiniMessage,
  deriveTransportKeys,
  ecdhSecret,
  encodeCassiniMessage,
  generateEphemeralKeypair,
  mpkeyFromRoute,
} from "./cassini.mjs";
import { concatBytes } from "../codec/bytes.mjs";
import { AmeCallError } from "../line/errors.mjs";

function invalidArgument(message, cause) {
  return new AmeCallError(message, { code: "INVALID_ARGUMENT", cause });
}

function callStateError(message) {
  return new AmeCallError(message, { code: "CALL_STATE" });
}

function sanitizeMs(value, fallback, min = 0, max = 2147483647) {
  if (value === undefined || value === null) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min) return fallback;
  return Math.min(n, max);
}

function assertHeaderValue(value, name, max) {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new RangeError(`${name} must be an integer in 0..${max}`);
  }
  return value;
}

export function shuffleChunkHeader(logical) {
  assertHeaderValue(logical, "logical", 0xffff);
  const l = logical & 0xffff;
  return (((l & 0x0f) << 12) | ((l & 0x10) << 7) | (l >> 5)) & 0xffff;
}

export function unshuffleChunkHeader(wire) {
  assertHeaderValue(wire, "wire", 0xffff);
  const w = wire & 0xffff;
  return (((w >> 12) & 0x0f) | ((w >> 7) & 0x10) | ((w & 0x7ff) << 5)) & 0xffff;
}

export function encodeFixedHeader(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("fixed header must be an object");
  }
  const type = assertHeaderValue(input.type ?? 0, "type", 3);
  const flagA = assertHeaderValue(input.flagA ?? 0, "flagA", 1);
  const length = assertHeaderValue(input.length, "length", 0x7ff);
  const flagB = assertHeaderValue(input.flagB ?? 0, "flagB", 1);
  const sequence = assertHeaderValue(input.sequence, "sequence", 0x1ffff);
  const w =
    (type << 30) |
    (flagA << 29) |
    (length << 18) |
    (flagB << 17) |
    sequence;
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, w >>> 0);
  return out;
}

export function decodeFixedHeader(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) {
    throw new RangeError("fixed header requires at least 4 bytes");
  }
  const w = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0);
  return {
    type: (w >>> 30) & 3,
    flagA: (w >>> 29) & 1,
    length: (w >>> 18) & 0x7ff,
    flagB: (w >>> 17) & 1,
    sequence: w & 0x1ffff,
  };
}

function ctrIv(ctrBase, sequence) {
  const hi = (sequence >> 8) & 0xff;
  const lo = sequence & 0xff;
  const iv = new Uint8Array(16);
  for (let i = 0; i < 16; i++) iv[i] = ctrBase[i] ^ (i % 2 === 0 ? hi : lo);
  return iv;
}

function aesCtr(key, iv, data, decrypt = false) {
  const fn = decrypt ? createDecipheriv : createCipheriv;
  const cipher = fn("aes-128-ctr", key, iv);
  return new Uint8Array(Buffer.concat([cipher.update(data), cipher.final()]));
}

function frameTag(hmacKey, parts, tagLength) {
  const mac = createHmac("sha256", hmacKey);
  for (const p of parts) mac.update(p);
  return new Uint8Array(mac.digest().subarray(0, tagLength));
}

function assertFrameKeys(keys) {
  if (!keys || typeof keys !== "object") throw invalidArgument("frame keys are required");
  if (!(keys.aesKey instanceof Uint8Array) || keys.aesKey.length !== 16) {
    throw invalidArgument("aesKey must be a 16-byte Uint8Array");
  }
  if (!(keys.ctrBase instanceof Uint8Array) || keys.ctrBase.length < 16) {
    throw invalidArgument("ctrBase must be a Uint8Array of at least 16 bytes");
  }
  if (!(keys.hmacKey instanceof Uint8Array) || keys.hmacKey.length === 0) {
    throw invalidArgument("hmacKey must be a non-empty Uint8Array");
  }
}

function assertTagLength(constants) {
  const tagLength = constants?.hmacTagLength;
  if (!Number.isInteger(tagLength) || tagLength < 1 || tagLength > 32) {
    throw invalidArgument("hmacTagLength must be an integer in 1..32");
  }
  return tagLength;
}

export function encodePlanetFrame(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw invalidArgument("encodePlanetFrame input must be an object");
  }
  const { plaintext, keys, sequence } = input;
  const bootstrapPrefix = input.bootstrapPrefix ?? null;
  const constants = input.constants ?? PROTOCOL_CONSTANTS;
  if (!(plaintext instanceof Uint8Array)) {
    throw invalidArgument("plaintext must be a Uint8Array");
  }
  if (bootstrapPrefix !== null && !(bootstrapPrefix instanceof Uint8Array)) {
    throw invalidArgument("bootstrapPrefix must be a Uint8Array or null");
  }
  assertFrameKeys(keys);
  const tagLength = assertTagLength(constants);
  if (!Number.isInteger(sequence) || sequence < 0 || sequence > 0x1ffff) {
    throw invalidArgument("sequence must be an integer in 0..131071");
  }
  const prefix = bootstrapPrefix ?? new Uint8Array(0);
  const bodyLength = prefix.length + plaintext.length + tagLength;
  if (bodyLength > 0x7ff) {
    throw invalidArgument("planet frame exceeds the 2047-byte body limit");
  }
  const chunk = new Uint8Array(2);
  new DataView(chunk.buffer).setUint16(0, shuffleChunkHeader(plaintext.length));
  const fixed = encodeFixedHeader({
    flagA: bootstrapPrefix ? 1 : 0,
    length: bodyLength,
    sequence,
  });
  const ciphertext = aesCtr(keys.aesKey, ctrIv(keys.ctrBase, sequence & 0xffff), plaintext);
  const tag = frameTag(keys.hmacKey, [chunk, fixed, prefix, ciphertext], tagLength);
  return concatBytes(chunk, fixed, prefix, ciphertext, tag);
}

export function decodePlanetFrame(frame, keys, opts = {}) {
  const options = opts ?? {};
  if (typeof options !== "object" || Array.isArray(options)) {
    throw invalidArgument("decodePlanetFrame options must be an object");
  }
  const constants = options.constants ?? PROTOCOL_CONSTANTS;
  const tagLength = assertTagLength(constants);
  assertFrameKeys(keys);
  if (!(frame instanceof Uint8Array)) {
    throw invalidArgument("planet frame must be a Uint8Array");
  }
  if (frame.length < 6 + tagLength) {
    throw new AmeCallError("planet frame too short", { code: "PROTOCOL" });
  }
  const prefixLength = options.bootstrapPrefixLength ?? 0;
  if (!Number.isInteger(prefixLength) || prefixLength < 0) {
    throw invalidArgument("bootstrapPrefixLength must be a non-negative integer");
  }
  const chunkWire = new DataView(frame.buffer, frame.byteOffset, 2).getUint16(0);
  const logical = unshuffleChunkHeader(chunkWire);
  const fixed = decodeFixedHeader(frame.subarray(2, 6));
  const body = frame.subarray(6);
  if (body.length < prefixLength + tagLength) {
    throw new AmeCallError("planet frame body too short", { code: "PROTOCOL" });
  }
  const prefix = body.subarray(0, prefixLength);
  const ciphertext = body.subarray(prefixLength, body.length - tagLength);
  const tag = body.subarray(body.length - tagLength);
  const expected = frameTag(
    keys.hmacKey,
    [frame.subarray(0, 2), frame.subarray(2, 6), prefix, ciphertext],
    tagLength,
  );
  if (expected.length !== tag.length || !timingSafeEqual(expected, tag)) {
    throw new AmeCallError("planet frame authentication failed", { code: "PROTOCOL" });
  }
  const plaintext = aesCtr(keys.aesKey, ctrIv(keys.ctrBase, fixed.sequence & 0xffff), ciphertext, true);
  return { plaintext, logical, fixed, prefix };
}

function isRtpLike(datagram) {
  return datagram.length >= 12 && (datagram[0] >> 6) === 2;
}

function mergeConstants(override) {
  if (override === undefined || override === null) return PROTOCOL_CONSTANTS;
  if (typeof override !== "object" || Array.isArray(override)) {
    throw invalidArgument("constants must be an object");
  }
  const merged = {
    ...PROTOCOL_CONSTANTS,
    ...override,
    msgIds: { ...PROTOCOL_CONSTANTS.msgIds, ...(override.msgIds ?? {}) },
    bodyTags: { ...PROTOCOL_CONSTANTS.bodyTags, ...(override.bodyTags ?? {}) },
  };
  assertTagLength(merged);
  if (!Number.isInteger(merged.bootstrapPrefixLength) || merged.bootstrapPrefixLength < 33) {
    throw invalidArgument("bootstrapPrefixLength must be an integer of at least 33");
  }
  return merged;
}

export class PlanetTransport {
  constructor(opts = {}) {
    const options = opts ?? {};
    if (typeof options !== "object" || Array.isArray(options)) {
      throw invalidArgument("PlanetTransport options must be an object");
    }
    for (const name of ["socketFactory", "debug", "onMessage", "onMedia", "onEnded", "rng"]) {
      if (options[name] !== undefined && typeof options[name] !== "function") {
        throw invalidArgument(`${name} must be a function`);
      }
    }
    this.localMid = options.localMid;
    this.route = options.route && typeof options.route === "object" ? options.route : {};
    this.constants = mergeConstants(options.constants);
    this.preferIpv6 = options.preferIpv6 ?? false;
    this.timeoutMs = sanitizeMs(options.timeoutMs, 10000, 1);
    this.keepaliveMs = sanitizeMs(options.keepaliveMs, 5000, 0);
    this.sendTimeoutMs = sanitizeMs(options.sendTimeoutMs, 5000, 1);
    this.socketFactory = options.socketFactory ?? ((family) => createSocket(family));
    this.debug = options.debug ?? (() => {});
    this.onMessage = options.onMessage ?? (() => {});
    this.onMedia = options.onMedia ?? (() => {});
    this.onEnded = options.onEnded ?? (() => {});
    this.rng = options.rng ?? randomBytes;
    this.keypair = options.keypair ?? generateEphemeralKeypair();
    if (
      !this.keypair ||
      !(this.keypair.privateKey instanceof Uint8Array) ||
      this.keypair.privateKey.length === 0 ||
      !(this.keypair.publicKey instanceof Uint8Array) ||
      this.keypair.publicKey.length !== 33
    ) {
      throw invalidArgument("keypair must have a privateKey and a 33-byte publicKey");
    }
    const take = (length) => {
      let out;
      try {
        out = this.rng(length);
      } catch (err) {
        throw invalidArgument("rng failed", err);
      }
      if (!(out instanceof Uint8Array) || out.length !== length) {
        throw invalidArgument(`rng must return a ${length}-byte Uint8Array`);
      }
      return new Uint8Array(out);
    };
    if (options.seed !== undefined && options.seed !== null) {
      if (!(options.seed instanceof Uint8Array) || options.seed.length !== 16) {
        throw invalidArgument("seed must be a 16-byte Uint8Array");
      }
      this.seed = new Uint8Array(options.seed);
    } else {
      this.seed = take(16);
    }
    this.localNonce = take(16);
    this.remoteNonce = null;
    this.sessionUuid = take(16);
    if (options.callUuid !== undefined && (typeof options.callUuid !== "string" || options.callUuid.length === 0)) {
      throw invalidArgument("callUuid must be a non-empty string");
    }
    this.callUuid = options.callUuid ?? Buffer.from(take(16)).toString("hex");
    this.sequence = new DataView(take(4).buffer).getUint32(0) & 0x1ffff;
    this.msgCounter = 0;
    this.socket = null;
    this.endpoint = null;
    this.mediaEndpoint = null;
    this.keys = null;
    this.peerPub = null;
    this.bootstrapSent = false;
    this.setupSent = false;
    this.closed = false;
    this.endReason = null;
    this.waiters = [];
    this.messageQueue = [];
    this.keepaliveTimer = null;
    this.lastReceivedAt = 0;
    this._connectPromise = null;
    this._closePromise = null;
    this._bootstrapCache = null;
    this.ended = new Promise((resolve) => {
      this._resolveEnded = resolve;
    });
  }

  #safeDebug(event) {
    try {
      this.debug(event);
    } catch {}
  }

  #safeCallback(fn, ...args) {
    try {
      fn(...args);
    } catch (err) {
      this.#safeDebug({ type: "callback-error", message: err?.message ?? String(err) });
    }
  }

  endpoints() {
    const port = this.route.voipUdpPort;
    const validPort = Number.isInteger(port) && port >= 1 && port <= 65535;
    const make = (host, family) => {
      const first = typeof host === "string" ? host.split(",")[0].trim() : "";
      return validPort && first.length > 0 ? { host: first, port, family } : null;
    };
    const v4 = make(this.route.voipAddress, "udp4");
    const v6 = make(this.route.voipAddress6, "udp6");
    const list = this.preferIpv6 ? [v6, v4] : [v4, v6];
    return list.filter(Boolean);
  }

  connect() {
    if (this.closed) {
      return Promise.reject(new AmeCallError("planet transport closed", { code: "ABORTED" }));
    }
    if (this._connectPromise) return this._connectPromise;
    this._connectPromise = this.#connect().catch((err) => {
      this._connectPromise = null;
      throw err;
    });
    return this._connectPromise;
  }

  async #connect() {
    const peerPub = mpkeyFromRoute(this.route);
    if (!peerPub || peerPub.length !== 33) {
      throw new AmeCallError("route commParam.mpkey missing or invalid", { code: "PROTOCOL" });
    }
    this.peerPub = peerPub;
    const secret = ecdhSecret(this.keypair.privateKey, peerPub);
    this.keys = deriveTransportKeys({
      localPub: this.keypair.publicKey,
      peerPub,
      secret,
      seed: this.seed,
      constants: this.constants,
    });
    const candidates = this.endpoints();
    if (candidates.length === 0) {
      throw new AmeCallError("route has no UDP endpoint", { code: "PROTOCOL" });
    }
    let lastError = null;
    for (const candidate of candidates) {
      if (this.closed) {
        throw new AmeCallError("planet transport closed", { code: "ABORTED" });
      }
      try {
        await this.#openSocket(candidate);
        if (this.closed) {
          try { this.socket?.close(); } catch {}
          this.socket = null;
          throw new AmeCallError("planet transport closed", { code: "ABORTED" });
        }
        this.endpoint = candidate;
        this.mediaEndpoint = { ...candidate };
        this.#safeDebug({ type: "connected", family: candidate.family });
        return candidate;
      } catch (err) {
        if (this.closed) throw err;
        lastError = err;
        this.#safeDebug({ type: "connect-failed", family: candidate.family });
      }
    }
    throw lastError ?? new AmeCallError("planet connect failed", { code: "NETWORK", retryable: true });
  }

  #openSocket(candidate) {
    return new Promise((resolve, reject) => {
      let socket;
      try {
        socket = this.socketFactory(candidate.family);
      } catch (err) {
        reject(new AmeCallError("planet socket creation failed", {
          code: "NETWORK",
          retryable: true,
          cause: err,
        }));
        return;
      }
      if (
        !socket ||
        typeof socket.on !== "function" ||
        typeof socket.send !== "function" ||
        typeof socket.close !== "function"
      ) {
        reject(invalidArgument("socketFactory must return a UDP-like socket"));
        return;
      }
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { socket.close(); } catch {}
        reject(new AmeCallError("planet socket bind timeout", {
          code: "CALL_TIMEOUT",
          retryable: true,
        }));
      }, this.timeoutMs);
      const fail = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { socket.close(); } catch {}
        reject(err instanceof AmeCallError ? err : new AmeCallError(
          `planet socket failed: ${err?.message ?? String(err)}`,
          { code: "NETWORK", retryable: true, cause: err },
        ));
      };
      try {
        socket.on("error", (err) => {
          if (!settled) {
            fail(err);
          } else if (this.socket === socket && !this.closed) {
            this.#safeDebug({ type: "socket-error" });
            this.#finish({
              by: "error",
              reason: "socket-error",
              error: new AmeCallError(
                `planet socket failed: ${err?.message ?? String(err)}`,
                { code: "NETWORK", retryable: true, cause: err },
              ),
            });
          }
        });
        socket.on("message", (msg, rinfo) => {
          const datagram = msg instanceof Uint8Array ? new Uint8Array(msg) : null;
          if (datagram) this.#handleDatagram(datagram, rinfo);
        });
        socket.on("close", () => {
          if (settled && this.socket === socket && !this.closed) {
            this.#finish({ by: "error", reason: "socket-closed" });
          }
        });
      } catch (err) {
        fail(err);
        return;
      }
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.closed) {
          try { socket.close(); } catch {}
          reject(new AmeCallError("planet transport closed", { code: "ABORTED" }));
          return;
        }
        this.socket = socket;
        resolve();
      };
      if (typeof socket.bind === "function") {
        try {
          socket.bind(0, done);
        } catch (err) {
          fail(err);
        }
      } else {
        done();
      }
    });
  }

  setMediaEndpoint(host, port) {
    if (typeof host !== "string" || host.length === 0) return false;
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
    this.mediaEndpoint = { host, port, family: this.endpoint?.family ?? "udp4" };
    return true;
  }

  #nextSequence() {
    const seq = this.sequence;
    this.sequence = (this.sequence + 1) & 0x1ffff;
    return seq;
  }

  async sendCassini(name, payload = {}, opts = {}) {
    if (this.closed) throw callStateError("planet transport closed");
    if (!this.socket || !this.endpoint || !this.keys) {
      throw callStateError("planet transport not connected");
    }
    if (typeof name !== "string" || name.length === 0) {
      throw invalidArgument("message name must be a non-empty string");
    }
    const options = opts ?? {};
    const plaintext = encodeCassiniMessage({
      name,
      payload: payload ?? {},
      callUuid: this.callUuid,
      deviceInfo: options.deviceInfo,
      params: options.params,
      header: {
        userId: this.localMid,
        msgId: options.msgId ?? this.constants.msgIds[name],
        uuid: this.sessionUuid,
        userPub: this.keypair.publicKey,
        locNonce: this.localNonce,
        rmtNonce: this.remoteNonce ?? undefined,
      },
    });
    const bootstrap = !this.bootstrapSent;
    const prefix = bootstrap
      ? concatBytes(this.keypair.publicKey, this.seed)
      : null;
    const frame = encodePlanetFrame({
      plaintext,
      keys: this.keys.send,
      sequence: this.#nextSequence(),
      bootstrapPrefix: prefix,
      constants: this.constants,
    });
    await this.#sendRaw(frame, this.endpoint, options.sendTimeoutMs);
    this.bootstrapSent = true;
    if (name === "setup_req" || name === "participate_req" || name === "verify_req") {
      this.setupSent = true;
    }
    this.#safeDebug({ type: "send", name, bytes: frame.length, bootstrap });
    return frame;
  }

  #sendRaw(data, endpoint, timeoutMs) {
    return new Promise((resolve, reject) => {
      if (!this.socket || !endpoint) {
        reject(callStateError("planet transport not connected"));
        return;
      }
      const limit = sanitizeMs(timeoutMs, this.sendTimeoutMs, 1);
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new AmeCallError("planet UDP send timeout", {
          code: "NETWORK",
          retryable: true,
        }));
      }, limit);
      const done = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) {
          reject(new AmeCallError(`planet UDP send failed: ${err?.message ?? String(err)}`, {
            code: "NETWORK",
            retryable: true,
            cause: err,
          }));
        } else {
          resolve();
        }
      };
      try {
        this.socket.send(data, endpoint.port, endpoint.host, done);
      } catch (err) {
        done(err);
      }
    });
  }

  async sendMedia(packet) {
    if (this.closed) throw callStateError("planet transport closed");
    if (!this.socket) throw callStateError("planet transport not connected");
    if (!(packet instanceof Uint8Array) || packet.length === 0) {
      throw invalidArgument("media packet must be a non-empty Uint8Array");
    }
    await this.#sendRaw(packet, this.mediaEndpoint ?? this.endpoint);
  }

  #handleDatagram(datagram, rinfo) {
    if (this.closed) return;
    this.lastReceivedAt = Date.now();
    const fromMedia =
      this.mediaEndpoint &&
      rinfo &&
      rinfo.address === this.mediaEndpoint.host &&
      rinfo.port === this.mediaEndpoint.port &&
      (rinfo.address !== this.endpoint?.host || rinfo.port !== this.endpoint?.port);
    if (fromMedia && isRtpLike(datagram)) {
      this.#safeCallback(this.onMedia, datagram, rinfo);
      return;
    }
    try {
      const decoded = this.#decodeIncoming(datagram);
      const message = decodeCassiniMessage(decoded.plaintext);
      if (message.header?.locNonce) this.remoteNonce = message.header.locNonce;
      this.#safeDebug({ type: "recv", name: message.name, bytes: datagram.length });
      this.#deliver(message);
      return;
    } catch {
      if (isRtpLike(datagram)) {
        this.#safeCallback(this.onMedia, datagram, rinfo);
        return;
      }
      this.#safeDebug({ type: "recv-dropped", bytes: datagram.length });
    }
  }

  #decodeIncoming(datagram) {
    try {
      return decodePlanetFrame(datagram, this.keys.recv, { constants: this.constants });
    } catch (firstErr) {
      const prefixLength = this.constants.bootstrapPrefixLength;
      if (datagram.length > 6 + prefixLength + this.constants.hmacTagLength) {
        const prefix = datagram.subarray(6, 6 + prefixLength);
        const peerPub = prefix.subarray(0, 33);
        const seed = prefix.subarray(33, 49);
        if (seed.length === 16 && (peerPub[0] === 0x02 || peerPub[0] === 0x03)) {
          const cacheKey = Buffer.from(prefix).toString("hex");
          let recvKeys = this._bootstrapCache?.key === cacheKey
            ? this._bootstrapCache.recvKeys
            : null;
          if (!recvKeys) {
            try {
              const secret = ecdhSecret(this.keypair.privateKey, new Uint8Array(peerPub));
              const derived = deriveTransportKeys({
                localPub: new Uint8Array(peerPub),
                peerPub: this.keypair.publicKey,
                secret,
                seed: new Uint8Array(seed),
                constants: this.constants,
              });
              recvKeys = derived.send;
            } catch {
              throw firstErr;
            }
            this._bootstrapCache = { key: cacheKey, recvKeys };
          }
          const decoded = decodePlanetFrame(datagram, recvKeys, {
            constants: this.constants,
            bootstrapPrefixLength: prefixLength,
          });
          this.peerPub = new Uint8Array(peerPub);
          this.keys = { ...this.keys, recv: recvKeys };
          return decoded;
        }
      }
      throw firstErr;
    }
  }

  #deliver(message) {
    if (this.closed) return;
    if (message.name === "info_req") {
      this.sendCassini("info_rsp", { result: 0 }).catch(() => {});
    }
    let delivered = false;
    for (let i = 0; i < this.waiters.length; i++) {
      const waiter = this.waiters[i];
      let matched = false;
      try {
        matched = Boolean(waiter.predicate(message));
      } catch (err) {
        this.#safeDebug({ type: "predicate-error", message: err?.message ?? String(err) });
      }
      if (matched) {
        this.waiters.splice(i, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(message);
        delivered = true;
        break;
      }
    }
    if (!delivered) {
      this.messageQueue.push(message);
      if (this.messageQueue.length > 64) this.messageQueue.shift();
    }
    this.#safeCallback(this.onMessage, message);
    if (message.name === "rel_req") {
      const reason = {
        by: "remote",
        relCode: message.payload?.relCode,
        releaser: message.payload?.releaser,
        reason: message.payload?.reason,
      };
      this.sendCassini("rel_rsp", { result: 0 }).catch(() => {});
      this.#finish(reason);
    }
  }

  waitForMessage(predicate, timeoutMs = this.timeoutMs) {
    if (typeof predicate !== "function") {
      return Promise.reject(invalidArgument("predicate must be a function"));
    }
    for (let i = 0; i < this.messageQueue.length; i++) {
      let matched = false;
      try {
        matched = Boolean(predicate(this.messageQueue[i]));
      } catch (err) {
        this.#safeDebug({ type: "predicate-error", message: err?.message ?? String(err) });
      }
      if (matched) {
        const [message] = this.messageQueue.splice(i, 1);
        return Promise.resolve(message);
      }
    }
    if (this.closed) {
      const code = this.endReason?.by === "remote"
        ? "CALL_REJECTED"
        : this.endReason?.by === "error"
          ? "NETWORK"
          : "ABORTED";
      return Promise.reject(new AmeCallError("planet transport closed", {
        code,
        retryable: code === "NETWORK",
      }));
    }
    const limit = sanitizeMs(timeoutMs, this.timeoutMs, 0);
    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve, reject, timer: null };
      waiter.timer = setTimeout(() => {
        const i = this.waiters.indexOf(waiter);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new AmeCallError("planet response timeout", {
          code: "CALL_TIMEOUT",
          retryable: true,
        }));
      }, limit);
      this.waiters.push(waiter);
    });
  }

  startKeepalive(intervalMs) {
    this.stopKeepalive();
    if (this.closed) return;
    const interval = sanitizeMs(intervalMs, this.keepaliveMs, 0, 3600000);
    if (!interval || interval <= 0) return;
    const clamped = Math.max(10, interval);
    this.keepaliveTimer = setInterval(() => {
      if (this.closed) {
        this.stopKeepalive();
        return;
      }
      this.sendCassini("keepalive", { timestampMs: BigInt(Date.now()) }).catch(() => {});
      if (this.socket && this.endpoint) {
        this.#sendRaw(new Uint8Array([0]), this.endpoint).catch(() => {});
      }
    }, clamped);
    if (typeof this.keepaliveTimer.unref === "function") this.keepaliveTimer.unref();
  }

  stopKeepalive() {
    if (this.keepaliveTimer) clearInterval(this.keepaliveTimer);
    this.keepaliveTimer = null;
  }

  #finish(reason) {
    if (this.closed) return;
    this.closed = true;
    this.endReason = reason;
    this.stopKeepalive();
    this.messageQueue.length = 0;
    for (const waiter of this.waiters.splice(0)) {
      clearTimeout(waiter.timer);
      const code = reason.by === "remote"
        ? "CALL_REJECTED"
        : reason.by === "error"
          ? "NETWORK"
          : "ABORTED";
      waiter.reject(new AmeCallError("planet transport ended", {
        code,
        retryable: code === "NETWORK",
        cause: reason.error,
      }));
    }
    try { this.socket?.close(); } catch {}
    this.socket = null;
    this._resolveEnded(reason);
    this.#safeCallback(this.onEnded, reason);
  }

  close(reason = "hangup") {
    if (this._closePromise) return this._closePromise;
    if (this.closed) return Promise.resolve();
    const text = typeof reason === "string" && reason.length > 0 ? reason : "hangup";
    this._closePromise = (async () => {
      this.stopKeepalive();
      if (this.setupSent && this.socket) {
        try {
          await this.sendCassini(
            "rel_req",
            { reason: text, releaser: this.localMid },
            { sendTimeoutMs: 1000 },
          );
        } catch {}
      }
      this.#finish({ by: "local", reason: text });
    })();
    return this._closePromise;
  }
}
