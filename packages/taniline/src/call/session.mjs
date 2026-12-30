// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import { randomBytes } from "node:crypto";
import { JitterBuffer } from "../audio/jitter-buffer.mjs";
import { Pacer } from "../audio/pacer.mjs";
import { PacketLossConcealer } from "../audio/plc.mjs";
import { CallStats } from "../audio/stats.mjs";
import { buildRtp, parseRtp } from "../media/rtp.mjs";
import { SrtpContext } from "../media/srtp.mjs";
import { PlanetTransport } from "./planet.mjs";
import {
  MEDIA_KEY_MODES,
  PROTOCOL_CONSTANTS,
  createOfferMaterial,
  decodeOffer,
  decodePlanetAddr,
  depacketizeEas2,
  deriveMediaKeys,
  encodeOffer,
  packetizeEas2,
} from "./cassini.mjs";
import { concatBytes } from "../codec/bytes.mjs";
import { AmeCallError } from "../line/errors.mjs";

export { AmeCallError };

const KNOWN_ERROR_CODES = new Set([
  "AUTH",
  "NETWORK",
  "CALL_REJECTED",
  "CALL_TIMEOUT",
  "CALL_STATE",
  "PROTOCOL",
  "E2EE",
  "CODEC",
  "INVALID_ARGUMENT",
  "ABORTED",
  "UNSUPPORTED",
  "UNKNOWN",
]);

function toAmeCallError(err, fallbackCode = "NETWORK") {
  if (err instanceof AmeCallError) return err;
  const code = KNOWN_ERROR_CODES.has(err?.code) ? err.code : fallbackCode;
  return new AmeCallError(err?.message ?? String(err), {
    code,
    retryable: Boolean(err?.retryable),
    cause: err,
  });
}

class Emitter {
  #handlers = new Map();
  on(event, handler) {
    if (typeof handler !== "function") {
      throw new AmeCallError("event handler must be a function", { code: "INVALID_ARGUMENT" });
    }
    if (!this.#handlers.has(event)) this.#handlers.set(event, new Set());
    this.#handlers.get(event).add(handler);
    return this;
  }
  once(event, handler) {
    if (typeof handler !== "function") {
      throw new AmeCallError("event handler must be a function", { code: "INVALID_ARGUMENT" });
    }
    const wrap = (value) => {
      this.off(event, wrap);
      handler(value);
    };
    wrap.original = handler;
    return this.on(event, wrap);
  }
  off(event, handler) {
    const set = this.#handlers.get(event);
    if (set) {
      set.delete(handler);
      for (const fn of [...set]) {
        if (fn.original === handler) set.delete(fn);
      }
    }
    return this;
  }
  emit(event, value) {
    for (const handler of [...(this.#handlers.get(event) ?? [])]) {
      try {
        handler(value);
      } catch (err) {
        if (event !== "error") this.emit("error", toAmeCallError(err, "UNKNOWN"));
      }
    }
  }
}

const DEFAULT_STABILITY = Object.freeze({
  jitterTargetMs: 100,
  jitterMinMs: 60,
  jitterMaxMs: 240,
  retry: { maxAttempts: 3, initialDelayMs: 500, maxDelayMs: 4000 },
  preferIpv6: false,
  keepaliveMs: 5000,
  answerTimeoutMs: 60000,
  connectTimeoutMs: 15000,
  statsIntervalMs: 1000,
});

function sanitizeNumber(value, fallback, min, max) {
  if (value === undefined || value === null) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function mergeStability(base, override) {
  const baseObj = base && typeof base === "object" && !Array.isArray(base) ? base : {};
  const overrideObj = override && typeof override === "object" && !Array.isArray(override) ? override : {};
  const merged = { ...DEFAULT_STABILITY, ...baseObj, ...overrideObj };
  const retryBase = baseObj.retry && typeof baseObj.retry === "object" ? baseObj.retry : {};
  const retryOverride = overrideObj.retry && typeof overrideObj.retry === "object" ? overrideObj.retry : {};
  const retry = { ...DEFAULT_STABILITY.retry, ...retryBase, ...retryOverride };
  merged.jitterMinMs = sanitizeNumber(merged.jitterMinMs, DEFAULT_STABILITY.jitterMinMs, 0, 10000);
  merged.jitterMaxMs = sanitizeNumber(merged.jitterMaxMs, DEFAULT_STABILITY.jitterMaxMs, 0, 10000);
  if (merged.jitterMaxMs < merged.jitterMinMs) merged.jitterMaxMs = merged.jitterMinMs;
  merged.jitterTargetMs = sanitizeNumber(merged.jitterTargetMs, DEFAULT_STABILITY.jitterTargetMs, 0, 10000);
  merged.keepaliveMs = sanitizeNumber(merged.keepaliveMs, DEFAULT_STABILITY.keepaliveMs, 0, 3600000);
  merged.answerTimeoutMs = sanitizeNumber(merged.answerTimeoutMs, DEFAULT_STABILITY.answerTimeoutMs, 1, 3600000);
  merged.connectTimeoutMs = sanitizeNumber(merged.connectTimeoutMs, DEFAULT_STABILITY.connectTimeoutMs, 1, 3600000);
  if (merged.statsIntervalMs === Infinity || merged.statsIntervalMs < 0) {
    merged.statsIntervalMs = 0;
  } else {
    merged.statsIntervalMs = sanitizeNumber(merged.statsIntervalMs, DEFAULT_STABILITY.statsIntervalMs, 0, 3600000);
  }
  merged.preferIpv6 = Boolean(merged.preferIpv6);
  merged.retry = {
    maxAttempts: Math.floor(sanitizeNumber(retry.maxAttempts, DEFAULT_STABILITY.retry.maxAttempts, 1, 20)),
    initialDelayMs: sanitizeNumber(retry.initialDelayMs, DEFAULT_STABILITY.retry.initialDelayMs, 0, 60000),
    maxDelayMs: sanitizeNumber(retry.maxDelayMs, DEFAULT_STABILITY.retry.maxDelayMs, 0, 60000),
  };
  return merged;
}

function silencePcm() {
  return new Int16Array(960);
}

export class CallSession extends Emitter {
  constructor(opts = {}) {
    super();
    const options = opts ?? {};
    if (typeof options !== "object" || Array.isArray(options)) {
      throw new AmeCallError("CallSession options must be an object", { code: "INVALID_ARGUMENT" });
    }
    this.id = options.id ?? Buffer.from(randomBytes(8)).toString("hex");
    this.kind = options.kind ?? "direct";
    this.peerMid = options.peerMid;
    this.localMid = options.localMid;
    this.audioMode = options.audioMode ?? "pcm";
    this.audioSource = options.audioSource;
    this.audioSink = options.audioSink;
    this.codec = options.codec ?? null;
    this.bitrate = options.bitrate;
    this.emitLostPackets = options.emitLostPackets ?? false;
    this.stability = mergeStability(options.stabilityBase, options.stability);
    this.logger = options.logger && typeof options.logger === "object" ? options.logger : {};
    this.socketFactory = options.socketFactory;
    this.transportFactory = options.transportFactory;
    this.deviceId = options.deviceId;
    this.userAgent = options.userAgent ?? PROTOCOL_CONSTANTS.defaultUserAgent;
    this.mediaKeyMode =
      options.mediaKeyMode ??
      (this.kind === "group" ? "audio-secret-sender" : "audio-reverse-stage");
    this.mediaInactivityMs =
      options.mediaInactivityMs === undefined
        ? 30000
        : Number.isFinite(options.mediaInactivityMs) && options.mediaInactivityMs > 0
          ? Math.min(options.mediaInactivityMs, 3600000)
          : 0;
    this.state = "connecting";
    this.muted = false;
    this.startedAt = Date.now();
    this.connectedAt = null;
    this.transport = null;
    this.offerMaterial = createOfferMaterial();
    this.peerOffer = null;
    this.sendSrtp = null;
    this.recvSrtp = null;
    this.recvCandidates = [];
    this.ssrc = new DataView(new Uint8Array(randomBytes(4)).buffer).getUint32(0);
    this.rtpSeq = new DataView(new Uint8Array(randomBytes(2)).buffer).getUint16(0);
    this.rtpTimestamp = new DataView(new Uint8Array(randomBytes(4)).buffer).getUint32(0);
    this.groupPacketCount = 0;
    this.statsCounter = new CallStats({ frameMs: 20 });
    this.jitter = new JitterBuffer({
      frameMs: 20,
      minDelayMs: this.stability.jitterMinMs,
      maxDelayMs: this.stability.jitterMaxMs,
    });
    this.plc = new PacketLossConcealer();
    this.encoder = null;
    this.decoder = null;
    this.sendQueue = [];
    this.pendingGroupFrame = null;
    this.sourceAbort = new AbortController();
    this.sourceDone = false;
    this._sourceIterable = null;
    this.sinkPending = 0;
    this.levelIn = 0;
    this.levelOut = 0;
    this.participants = [];
    this._hangupPromise = null;
    this._endedInfo = null;
    this._started = false;
    this._mediaStarted = false;
    this._cleanedUp = false;
    this._signal = null;
    this._signalHandler = null;
    this.ready = new Promise((resolve, reject) => {
      this._resolveReady = resolve;
      this._rejectReady = reject;
    });
    this.ready.catch(() => {});
    this.ended = new Promise((resolve) => {
      this._resolveEnded = resolve;
    });
    if (options.signal !== undefined && options.signal !== null) {
      const signal = options.signal;
      if (typeof signal !== "object" || typeof signal.addEventListener !== "function") {
        throw new AmeCallError("signal must be an AbortSignal", { code: "INVALID_ARGUMENT" });
      }
      this._signal = signal;
      this._signalHandler = () => {
        this.hangup("aborted").catch(() => {});
      };
      if (signal.aborted) {
        queueMicrotask(() => this.hangup("aborted").catch(() => {}));
      } else {
        signal.addEventListener("abort", this._signalHandler, { once: true });
      }
    }
  }

  #setState(state) {
    if (this.state === state) return;
    if (this.state === "ended" || this.state === "failed") return;
    this.state = state;
    this.emit("state", state);
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
  }

  stats() {
    const snap = this.statsCounter.snapshot();
    return {
      state: this.state,
      startedAt: this.startedAt,
      connectedAt: this.connectedAt ?? undefined,
      durationMs: Date.now() - this.startedAt,
      packetsSent: snap.totals.sentPackets,
      packetsReceived: snap.totals.receivedPackets,
      packetsLost: snap.lostPackets,
      lossRate: snap.lossRate,
      jitterMs: this.jitter.jitterMs || snap.jitterMs,
      roundTripMs: snap.rtt.samples > 0 ? snap.rtt.ewmaMs : undefined,
      jitterBufferMs: this.jitter.targetDelayMs,
      audioLevelIn: this.levelIn,
      audioLevelOut: this.levelOut,
    };
  }

  #validateAudio() {
    if (this.kind !== "direct" && this.kind !== "group") {
      throw new AmeCallError(`unknown call kind ${String(this.kind)}`, { code: "INVALID_ARGUMENT" });
    }
    if (!this.audioSource || !this.audioSink) {
      throw new AmeCallError("audioSource and audioSink are required", { code: "INVALID_ARGUMENT" });
    }
    const source = this.audioSource;
    const sourceOk =
      typeof source === "object" &&
      (typeof source.packets === "function" ||
        typeof source.frames === "function" ||
        typeof source[Symbol.asyncIterator] === "function" ||
        typeof source[Symbol.iterator] === "function");
    if (!sourceOk) {
      throw new AmeCallError("audioSource must be an async iterable or provide packets()/frames()", {
        code: "INVALID_ARGUMENT",
      });
    }
    const sink = this.audioSink;
    if (typeof sink !== "function" && typeof sink?.write !== "function") {
      throw new AmeCallError("audioSink must be a function or provide write()", {
        code: "INVALID_ARGUMENT",
      });
    }
    if (this.audioMode !== "pcm" && this.audioMode !== "opus") {
      throw new AmeCallError(`unknown audioMode ${String(this.audioMode)}`, { code: "INVALID_ARGUMENT" });
    }
    if (this.audioMode === "pcm") {
      if (!this.codec) {
        throw new AmeCallError("PCM mode requires a codec factory", { code: "CODEC" });
      }
      if (typeof this.codec.createEncoder !== "function" || typeof this.codec.createDecoder !== "function") {
        throw new AmeCallError("codec must provide createEncoder() and createDecoder()", { code: "CODEC" });
      }
    }
    if (!MEDIA_KEY_MODES.includes(this.mediaKeyMode)) {
      throw new AmeCallError(`unknown mediaKeyMode ${String(this.mediaKeyMode)}`, {
        code: "INVALID_ARGUMENT",
      });
    }
    if (
      this.bitrate !== undefined &&
      (!Number.isFinite(this.bitrate) || this.bitrate <= 0 || this.bitrate > 512000)
    ) {
      throw new AmeCallError("bitrate must be a finite number in 1..512000", {
        code: "INVALID_ARGUMENT",
      });
    }
    if (this.socketFactory !== undefined && typeof this.socketFactory !== "function") {
      throw new AmeCallError("socketFactory must be a function", { code: "INVALID_ARGUMENT" });
    }
    if (this.transportFactory !== undefined && typeof this.transportFactory !== "function") {
      throw new AmeCallError("transportFactory must be a function", { code: "INVALID_ARGUMENT" });
    }
  }

  #assertActive() {
    if (this._endedInfo || this.state === "ending" || this.state === "ended" || this.state === "failed") {
      throw new AmeCallError("call session has ended", { code: "ABORTED" });
    }
  }

  #beginStart() {
    if (this._started || this._endedInfo) {
      this.emit(
        "error",
        new AmeCallError("call session has already started or ended", { code: "CALL_STATE" }),
      );
      return false;
    }
    this._started = true;
    return true;
  }

  async #sleepOrEnded(ms) {
    let timer = null;
    try {
      await Promise.race([
        new Promise((resolve) => {
          timer = setTimeout(resolve, Math.min(Math.max(0, ms), 2147483647));
        }),
        this.ended,
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  #emitLateError(err, fallbackCode = "UNKNOWN") {
    if (this._endedInfo) return;
    this.emit("error", toAmeCallError(err, fallbackCode));
  }

  #makeTransport(route) {
    const opts = {
      localMid: this.localMid,
      route,
      preferIpv6: this.stability.preferIpv6,
      keepaliveMs: this.stability.keepaliveMs,
      socketFactory: this.socketFactory,
      debug: (event) => {
        try {
          this.logger.debug?.("planet", event);
        } catch {}
      },
      onMedia: (datagram) => this.#handleMedia(datagram),
      onEnded: (reason) => {
        if (this.state === "ended" || this.state === "failed" || this.state === "ending") return;
        if (reason.by === "remote") {
          this.#finishEnded({
            reason: reason.reason ?? "remote-release",
            by: "remote",
          });
        } else if (reason.by === "error" && this.state === "in-call") {
          this.#fail(
            reason.error instanceof AmeCallError
              ? reason.error
              : new AmeCallError("call transport failed", { code: "NETWORK", retryable: true }),
          );
        }
      },
    };
    const transport = this.transportFactory ? this.transportFactory(opts) : new PlanetTransport(opts);
    if (
      !transport ||
      typeof transport.connect !== "function" ||
      typeof transport.sendCassini !== "function" ||
      typeof transport.waitForMessage !== "function" ||
      typeof transport.close !== "function"
    ) {
      throw new AmeCallError("transportFactory must return a planet-like transport", {
        code: "INVALID_ARGUMENT",
      });
    }
    return transport;
  }

  async #attemptOutgoing(acquireRoute) {
    const route = await acquireRoute();
    this.#assertActive();
    if (!route || typeof route !== "object") {
      throw new AmeCallError("call route acquisition returned nothing", { code: "PROTOCOL", retryable: true });
    }
    if (route.fakeCall) {
      throw new AmeCallError("call route is a fake call; peer will not ring", { code: "CALL_REJECTED" });
    }
    const transport = this.#makeTransport(route);
    this.transport = transport;
    await transport.connect();
    this.#assertActive();
    const setupRspPromise = transport.waitForMessage(
      (m) => m.name === "setup_rsp" || m.name === "rel_req",
      this.stability.connectTimeoutMs,
    );
    setupRspPromise.catch(() => {});
    await transport.sendCassini(
      "setup_req",
      {
        toMid: this.peerMid,
        fromToken: route.fromToken,
        svcId: PROTOCOL_CONSTANTS.svcAudio,
        tgtSvcId: PROTOCOL_CONSTANTS.svcAudio,
        offer: encodeOffer(this.offerMaterial, { bitrate: this.bitrate }),
        credential: await credentialFrom(route.fromToken, transport.callUuid),
        userAgent: this.userAgent,
        deviceId: this.deviceId,
        fromZone: route.fromZone,
        toZone: route.toZone,
        stid: route.stid,
        encFromMid: route.encFromMid,
        encToMid: route.encToMid,
        callType: 1,
      },
      { deviceInfo: this.userAgent },
    );
    const setupRsp = await setupRspPromise;
    this.#assertActive();
    if (setupRsp.name === "rel_req" || (setupRsp.payload?.result ?? 0) !== 0) {
      throw new AmeCallError(
        `setup rejected${setupRsp.payload?.relPhrase ? `: ${setupRsp.payload.relPhrase}` : ""}`,
        { code: "CALL_REJECTED" },
      );
    }
    this.#setState("ringing");
    transport.startKeepalive?.(keepaliveFromRsp(setupRsp.payload, this.stability.keepaliveMs));
    const connReq = await this.#waitConnReq(transport);
    this.#assertActive();
    return { transport, connReq };
  }

  async #waitConnReq(transport) {
    const deadline = Date.now() + this.stability.answerTimeoutMs;
    for (;;) {
      this.#assertActive();
      const remain = deadline - Date.now();
      if (remain <= 0) {
        throw new AmeCallError("peer did not answer in time", { code: "CALL_TIMEOUT" });
      }
      const msg = await transport.waitForMessage(
        (m) => m.name === "conn_req" || m.name === "rel_req",
        remain,
      );
      this.#assertActive();
      if (msg.name === "rel_req") {
        throw new AmeCallError("peer rejected or ended the call", { code: "CALL_REJECTED" });
      }
      const offer = decodeOffer(msg.payload?.answer ?? msg.payload?.offer);
      if (offer?.mediaPubKey?.length === 33) {
        await transport.sendCassini("conn_rsp", {
          result: 0,
          answer: encodeOffer(this.offerMaterial, { bitrate: this.bitrate }),
          svcId: PROTOCOL_CONSTANTS.svcAudio,
          tgtSvcId: PROTOCOL_CONSTANTS.svcAudio,
        });
        this.#answerDuplicateConnReq(transport);
        return msg;
      }
    }
  }

  #answerDuplicateConnReq(transport) {
    const loop = async () => {
      while (!transport.closed && this.state !== "ended" && this.state !== "failed") {
        try {
          await transport.waitForMessage((m) => m.name === "conn_req", 60000);
          if (transport.closed || this._endedInfo) return;
          await transport.sendCassini("conn_rsp", {
            result: 0,
            answer: encodeOffer(this.offerMaterial, { bitrate: this.bitrate }),
            svcId: PROTOCOL_CONSTANTS.svcAudio,
            tgtSvcId: PROTOCOL_CONSTANTS.svcAudio,
          });
        } catch (err) {
          if (err?.code === "CALL_TIMEOUT" && !transport.closed && !this._endedInfo) continue;
          return;
        }
      }
    };
    loop().catch(() => {});
  }

  async startOutgoing(acquireRoute) {
    if (!this.#beginStart()) return;
    try {
      this.#validateAudio();
      if (typeof acquireRoute !== "function") {
        throw new AmeCallError("acquireRoute must be a function", { code: "INVALID_ARGUMENT" });
      }
      if (!this.peerMid || !this.localMid) {
        throw new AmeCallError("peerMid and localMid are required", { code: "INVALID_ARGUMENT" });
      }
      if (this.peerMid === this.localMid) {
        throw new AmeCallError("cannot call yourself", { code: "INVALID_ARGUMENT" });
      }
      const retry = this.stability.retry;
      let lastError = null;
      for (let attempt = 1; attempt <= retry.maxAttempts; attempt++) {
        try {
          const { transport, connReq } = await this.#attemptOutgoing(acquireRoute);
          this.#beginMedia(transport, connReq);
          return;
        } catch (err) {
          lastError = toAmeCallError(err);
          const ringing = this.state === "ringing" || this.state === "in-call";
          const transport = this.transport;
          try { await transport?.close("retry"); } catch {}
          if (this.transport === transport) this.transport = null;
          if (this._endedInfo || this.state === "ending" || this.state === "ended") return;
          if (ringing || !isRetryable(lastError) || attempt >= retry.maxAttempts) {
            throw lastError;
          }
          this.#setState("connecting");
          const delay = Math.min(
            retry.maxDelayMs,
            retry.initialDelayMs * 2 ** (attempt - 1),
          );
          await this.#sleepOrEnded(delay);
          if (this._endedInfo || this.state === "ending" || this.state === "ended") return;
        }
      }
      throw lastError ?? new AmeCallError("call failed", { code: "UNKNOWN" });
    } catch (err) {
      if (!this._endedInfo) this.#fail(toAmeCallError(err));
    }
  }

  async startAnswer(incoming) {
    if (!this.#beginStart()) return;
    try {
      this.#validateAudio();
      if (!incoming || typeof incoming !== "object" || !incoming.route || !incoming.credential) {
        throw new AmeCallError("incoming call internal data missing", { code: "CALL_STATE" });
      }
      if (
        Number.isFinite(incoming.createdAt) &&
        Date.now() - incoming.createdAt > this.stability.answerTimeoutMs
      ) {
        throw new AmeCallError("incoming call expired", { code: "CALL_TIMEOUT" });
      }
      if (!this.deviceId) {
        throw new AmeCallError("deviceId is required to answer", { code: "INVALID_ARGUMENT" });
      }
      const transport = this.#makeTransport(incoming.route);
      this.transport = transport;
      await transport.connect();
      this.#assertActive();
      const verifyPromise = transport.waitForMessage(
        (m) => m.name === "verify_rsp" || m.name === "conn_req" || m.name === "rel_req",
        this.stability.connectTimeoutMs,
      );
      verifyPromise.catch(() => {});
      await transport.sendCassini(
        "verify_req",
        {
          callId: incoming.callId,
          credential: incoming.credential,
          deviceId: this.deviceId,
          userAgent: this.userAgent,
          svcId: PROTOCOL_CONSTANTS.svcAudio,
          fromToken: incoming.route.fromToken,
        },
        { deviceInfo: this.userAgent },
      );
      const verify = await verifyPromise;
      this.#assertActive();
      if (verify.name === "rel_req" || (verify.payload?.result ?? 0) !== 0) {
        throw new AmeCallError("incoming call verification rejected", { code: "CALL_REJECTED" });
      }
      const verifyOffer = decodeOffer(verify.payload?.offer);
      let peerMsg = verifyOffer?.mediaPubKey?.length === 33 ? verify : null;
      await transport.sendCassini(
        "conn_req",
        {
          answer: encodeOffer(this.offerMaterial, { bitrate: this.bitrate }),
          svcId: PROTOCOL_CONSTANTS.svcAudio,
          tgtSvcId: PROTOCOL_CONSTANTS.svcAudio,
          devId: this.deviceId,
          result: 0,
        },
        { deviceInfo: this.userAgent },
      );
      this.#assertActive();
      if (!peerMsg) {
        peerMsg = await transport.waitForMessage(
          (m) =>
            (m.name === "conn_rsp" || m.name === "conn_req") &&
            decodeOffer(m.payload?.answer ?? m.payload?.offer)?.mediaPubKey?.length === 33,
          this.stability.connectTimeoutMs,
        );
      }
      this.#assertActive();
      transport.startKeepalive?.(keepaliveFromRsp(verify.payload, this.stability.keepaliveMs));
      this.#beginMedia(transport, peerMsg);
    } catch (err) {
      if (!this._endedInfo) this.#fail(toAmeCallError(err));
    }
  }

  async startGroup(acquireGroupRoute) {
    if (!this.#beginStart()) return;
    try {
      this.#validateAudio();
      if (typeof acquireGroupRoute !== "function") {
        throw new AmeCallError("acquireGroupRoute must be a function", { code: "INVALID_ARGUMENT" });
      }
      if (!this.peerMid || !this.localMid) {
        throw new AmeCallError("chatMid and localMid are required", { code: "INVALID_ARGUMENT" });
      }
      const retry = this.stability.retry;
      let lastError = null;
      for (let attempt = 1; attempt <= retry.maxAttempts; attempt++) {
        try {
          const route = await acquireGroupRoute();
          this.#assertActive();
          if (!route || typeof route !== "object") {
            throw new AmeCallError("group route acquisition returned nothing", {
              code: "PROTOCOL",
              retryable: true,
            });
          }
          const transport = this.#makeTransport(route);
          this.transport = transport;
          await transport.connect();
          this.#assertActive();
          const rspPromise = transport.waitForMessage(
            (m) => m.name === "participate_rsp" || m.name === "rel_req",
            this.stability.connectTimeoutMs,
          );
          rspPromise.catch(() => {});
          await transport.sendCassini(
            "participate_req",
            {
              roomId: this.peerMid,
              token: route.token,
              offer: encodeOffer(this.offerMaterial, { bitrate: this.bitrate }),
              credential: await credentialFrom(route.token, transport.callUuid),
              userAgent: this.userAgent,
              deviceId: this.deviceId,
              fromZone: route.fromZone,
              svcId: PROTOCOL_CONSTANTS.svcGroupAudio,
              tgtSvcId: PROTOCOL_CONSTANTS.svcGroupAudio,
              subsType: 1,
            },
            { deviceInfo: this.userAgent },
          );
          const rsp = await this.#waitParticipateFinal(transport, rspPromise);
          this.#assertActive();
          const sendIds = Array.isArray(rsp.payload?.sendIds) ? rsp.payload.sendIds : [];
          const recvIds = Array.isArray(rsp.payload?.recvIds) ? rsp.payload.recvIds : [];
          if (!rsp.payload?.mChanId || sendIds.length === 0 || recvIds.length === 0) {
            throw new AmeCallError("group participate answer incomplete", {
              code: "PROTOCOL",
              retryable: true,
            });
          }
          this.ssrc = sendIds[0] >>> 0;
          if (Array.isArray(rsp.payload?.memberMids) && rsp.payload.memberMids.length > 0) {
            this.participants = rsp.payload.memberMids.map((mid) => ({ mid, speaking: false }));
            this.emit("participants", this.participants);
          }
          transport.startKeepalive?.(keepaliveFromRsp(rsp.payload, this.stability.keepaliveMs));
          this.#beginMedia(transport, rsp);
          return;
        } catch (err) {
          lastError = toAmeCallError(err);
          const transport = this.transport;
          try { await transport?.close("retry"); } catch {}
          if (this.transport === transport) this.transport = null;
          if (this._endedInfo || this.state === "ending" || this.state === "ended") return;
          if (!isRetryable(lastError) || attempt >= retry.maxAttempts) throw lastError;
          const delay = Math.min(retry.maxDelayMs, retry.initialDelayMs * 2 ** (attempt - 1));
          await this.#sleepOrEnded(delay);
          if (this._endedInfo || this.state === "ending" || this.state === "ended") return;
        }
      }
      throw lastError ?? new AmeCallError("group call failed", { code: "UNKNOWN" });
    } catch (err) {
      if (!this._endedInfo) this.#fail(toAmeCallError(err));
    }
  }

  async #waitParticipateFinal(transport, firstPromise) {
    const deadline = Date.now() + this.stability.answerTimeoutMs;
    let msg = await firstPromise;
    for (;;) {
      this.#assertActive();
      if (msg.name === "rel_req" || (msg.payload?.result ?? 0) !== 0) {
        throw new AmeCallError("group participate rejected", { code: "CALL_REJECTED" });
      }
      const complete =
        msg.payload?.mChanId &&
        (Array.isArray(msg.payload?.sendIds) ? msg.payload.sendIds.length : 0) > 0 &&
        (Array.isArray(msg.payload?.recvIds) ? msg.payload.recvIds.length : 0) > 0;
      if (complete) return msg;
      const remain = deadline - Date.now();
      if (remain <= 0) {
        throw new AmeCallError("group participate answer incomplete in time", {
          code: "CALL_TIMEOUT",
          retryable: true,
        });
      }
      msg = await transport.waitForMessage(
        (m) => m.name === "participate_rsp" || m.name === "rel_req",
        Math.min(this.stability.connectTimeoutMs, remain),
      );
    }
  }

  #beginMedia(transport, peerMsg) {
    this.#assertActive();
    if (this._mediaStarted) {
      throw new AmeCallError("media has already started", { code: "CALL_STATE" });
    }
    const peerOffer = decodeOffer(
      peerMsg?.payload?.answer ?? peerMsg?.payload?.offer,
    );
    if (peerOffer?.mediaPubKey?.length !== 33) {
      throw new AmeCallError("peer media offer missing or invalid", { code: "PROTOCOL" });
    }
    this.peerOffer = peerOffer;
    const addr = decodePlanetAddr(peerMsg.payload?.mAddr);
    if (addr?.ip && (addr.port || addr.ports?.[0])) {
      transport.setMediaEndpoint?.(addr.ip, addr.port || addr.ports[0]);
    }
    const modes = this.mediaKeyMode === "auto"
      ? ["audio-current", "audio-reverse-stage", "audio-sender-material", "audio-secret-sender"]
      : [this.mediaKeyMode];
    let derived;
    try {
      derived = modes.map((mode) =>
        deriveMediaKeys({ local: this.offerMaterial, peer: peerOffer, mode }),
      );
    } catch (err) {
      throw new AmeCallError("peer media key derivation failed", {
        code: "PROTOCOL",
        cause: err,
      });
    }
    this.sendSrtp = new SrtpContext({
      masterKey: derived[0].send.subarray(0, 16),
      masterSalt: derived[0].send.subarray(16, 30),
    });
    this.recvCandidates = derived.map(
      (d) =>
        new SrtpContext({
          masterKey: d.recv.subarray(0, 16),
          masterSalt: d.recv.subarray(16, 30),
        }),
    );
    this.recvSrtp = this.recvCandidates[0];
    if (this.audioMode === "pcm") {
      try {
        this.encoder = this.codec.createEncoder({
          sampleRate: 48000,
          channels: 1,
          frameDurationMs: 20,
          bitrate: this.bitrate,
        });
        if (!this.encoder || typeof this.encoder.encode !== "function") {
          throw new AmeCallError("codec encoder must provide encode()", { code: "CODEC" });
        }
        this.decoder = this.codec.createDecoder({ sampleRate: 48000, channels: 1 });
        if (!this.decoder || typeof this.decoder.decode !== "function") {
          throw new AmeCallError("codec decoder must provide decode()", { code: "CODEC" });
        }
      } catch (err) {
        if (err instanceof AmeCallError) throw err;
        throw new AmeCallError("codec initialization failed", { code: "CODEC", cause: err });
      }
    }
    this._mediaStarted = true;
    this.connectedAt = Date.now();
    this.#setState("in-call");
    this.#startSourcePump();
    this.#startPacers();
    this.#startStatsTimer();
    this.#startWatchdog();
    this._resolveReady();
  }

  #startSourcePump() {
    const source = this.audioSource;
    let iterable;
    try {
      iterable =
        this.audioMode === "opus"
          ? typeof source.packets === "function"
            ? source.packets(this.sourceAbort.signal)
            : source
          : typeof source.frames === "function"
            ? source.frames(this.sourceAbort.signal)
            : source;
    } catch (err) {
      this.#emitLateError(err, "UNKNOWN");
      this.sourceDone = true;
      return;
    }
    this._sourceIterable = iterable;
    (async () => {
      try {
        for await (const item of iterable) {
          if (this.state === "ended" || this.state === "failed" || this._endedInfo) break;
          this.sendQueue.push(item);
          if (this.sendQueue.length > 12) this.sendQueue.shift();
        }
      } catch (err) {
        if (!this.sourceAbort.signal.aborted) this.#emitLateError(err, "UNKNOWN");
      } finally {
        this.sourceDone = true;
      }
    })().catch(() => {});
  }

  #silenceFrame() {
    if (this.audioMode === "pcm") return this.#encodePcm(silencePcm());
    return new Uint8Array(PROTOCOL_CONSTANTS.silenceOpus);
  }

  #nextOpusFrame() {
    const item = this.sendQueue.shift();
    if (this.muted || item === undefined || item === null) {
      return this.#silenceFrame();
    }
    if (this.audioMode === "opus") {
      const data = item instanceof Uint8Array ? item : item?.data;
      if (!(data instanceof Uint8Array) || data.length === 0 || data.length > 1275) {
        this.#emitLateError(
          new AmeCallError("opus source frame must be a Uint8Array of 1..1275 bytes", {
            code: "INVALID_ARGUMENT",
          }),
        );
        return this.#silenceFrame();
      }
      return data;
    }
    let samples;
    try {
      samples = normalizePcm(item);
    } catch (err) {
      this.#emitLateError(err, "INVALID_ARGUMENT");
      return this.#silenceFrame();
    }
    this.levelOut = rmsLevel(samples);
    return this.#encodePcm(samples);
  }

  #encodePcm(samples) {
    let packet;
    try {
      packet = this.encoder.encode({
        samples,
        sampleRate: 48000,
        channels: 1,
      });
    } catch (err) {
      throw new AmeCallError("opus encode failed", { code: "CODEC", cause: err });
    }
    if (packet === null || packet === undefined) {
      return new Uint8Array(PROTOCOL_CONSTANTS.silenceOpus);
    }
    if (!(packet instanceof Uint8Array) || packet.length === 0 || packet.length > 1275) {
      throw new AmeCallError("opus encoder returned an invalid packet", { code: "CODEC" });
    }
    return packet;
  }

  #startPacers() {
    const group = this.kind === "group";
    this.sendPacer = new Pacer({
      intervalMs: group ? 40 : 20,
      onTick: () => {
        try {
          this.#sendTick();
        } catch (err) {
          if (!this._endedInfo) this.#fail(toAmeCallError(err, "CODEC"));
        }
      },
      onError: (err) => this.#emitLateError(err, "UNKNOWN"),
    });
    this.recvPacer = new Pacer({
      intervalMs: 20,
      onTick: () => this.#recvTick(),
      onError: (err) => this.#emitLateError(err, "UNKNOWN"),
    });
    this.sendPacer.start();
    this.recvPacer.start();
  }

  #sendTick() {
    if (this.state !== "in-call" || this._endedInfo || !this.transport || !this.sendSrtp) return;
    let payload;
    let timestampStep;
    if (this.kind === "group") {
      const frameA = this.#nextOpusFrame();
      const frameB = this.#nextOpusFrame();
      const prefix =
        this.groupPacketCount < 2
          ? PROTOCOL_CONSTANTS.groupPrefixFirst
          : PROTOCOL_CONSTANTS.groupPrefixLater;
      try {
        payload = packetizeEas2(frameA, frameB, {
          prefix,
          activity: [frameActivity(frameA), frameActivity(frameB)],
        });
      } catch (err) {
        this.#emitLateError(err, "CODEC");
        const silence = new Uint8Array(PROTOCOL_CONSTANTS.silenceOpus);
        payload = packetizeEas2(silence, silence, {
          prefix,
          activity: [false, false],
        });
      }
      this.groupPacketCount++;
      timestampStep = 1920;
    } else {
      const opus = this.#nextOpusFrame();
      payload = concatBytes(new Uint8Array([PROTOCOL_CONSTANTS.audioPrefix]), opus);
      timestampStep = 960;
    }
    const rtp = buildRtp({
      payloadType: PROTOCOL_CONSTANTS.rtpPayloadType,
      sequenceNumber: this.rtpSeq,
      timestamp: this.rtpTimestamp,
      ssrc: this.ssrc,
      extension: { profile: PROTOCOL_CONSTANTS.rtpExtensionProfile, data: new Uint8Array(0) },
      payload,
    });
    this.rtpSeq = (this.rtpSeq + 1) & 0xffff;
    this.rtpTimestamp = (this.rtpTimestamp + timestampStep) >>> 0;
    const packet = this.sendSrtp.protect(rtp);
    this.statsCounter.recordSent(packet.length);
    const transport = this.transport;
    Promise.resolve()
      .then(() => transport.sendMedia(packet))
      .catch((err) => this.#emitLateError(err, "NETWORK"));
  }

  #handleMedia(datagram) {
    if (this._endedInfo || !(datagram instanceof Uint8Array) || datagram.length === 0) return;
    if (!this.recvSrtp) return;
    try {
      let plain = null;
      let lastErr = null;
      for (const candidate of this.recvCandidates) {
        try {
          plain = candidate.unprotect(datagram);
          if (candidate !== this.recvSrtp) {
            this.recvSrtp = candidate;
            this.recvCandidates = [candidate];
          }
          break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (!plain) {
        try {
          this.logger.debug?.("srtp-drop", { reason: lastErr?.name });
        } catch {}
        return;
      }
      let rtp;
      try {
        rtp = parseRtp(plain);
      } catch {
        return;
      }
      this.lastMediaAt = Date.now();
      this.statsCounter.recordReceived(rtp.sequenceNumber, datagram.length);
      if (this.kind === "group") {
        try {
          const { frames } = depacketizeEas2(rtp.payload);
          this.jitter.push((rtp.sequenceNumber * 2) & 0xffff, frames[0]);
          this.jitter.push((rtp.sequenceNumber * 2 + 1) & 0xffff, frames[1]);
        } catch {
          return;
        }
      } else {
        const opus = rtp.payload.length > 0 ? rtp.payload.subarray(1) : rtp.payload;
        if (opus.length === 0) return;
        this.jitter.push(rtp.sequenceNumber, new Uint8Array(opus));
      }
    } catch (err) {
      try {
        this.logger.debug?.("media-drop", { reason: err?.name });
      } catch {}
    }
  }

  #recvTick() {
    if (this.state !== "in-call" || this._endedInfo) return;
    const slot = this.jitter.pull();
    if (slot.waiting && slot.missing === 0 && slot.packet === null) {
      if (!this.jitter.started) return;
    }
    const opus = slot.packet;
    if (this.audioMode === "opus") {
      if (opus) {
        this.#writeSink({ data: opus, durationMs: 20, sequence: slot.seq ?? undefined });
      } else if (this.emitLostPackets) {
        this.#writeSink({ data: new Uint8Array(0), durationMs: 20, sequence: slot.seq ?? undefined, lost: true });
      }
      return;
    }
    let frame = null;
    try {
      const decoded = this.decoder.decode(opus ?? null);
      frame = decoded ? normalizePcm(decoded) : null;
    } catch (err) {
      this.#emitLateError(
        new AmeCallError("opus decode failed", { code: "CODEC", cause: err }),
      );
      frame = null;
    }
    const played = this.plc.process(frame);
    this.levelIn = rmsLevel(played);
    this.#writeSink({ samples: played, sampleRate: 48000, channels: 1 });
  }

  #writeSink(value) {
    if (this._endedInfo || this.sinkPending > 3) return;
    const sink = this.audioSink;
    let result;
    try {
      result = typeof sink === "function" ? sink(value) : sink.write(value);
    } catch (err) {
      this.#emitLateError(err, "UNKNOWN");
      return;
    }
    if (result && (typeof result === "object" || typeof result === "function") && typeof result.then === "function") {
      this.sinkPending++;
      Promise.resolve(result)
        .catch((err) => this.#emitLateError(err, "UNKNOWN"))
        .finally(() => {
          this.sinkPending = Math.max(0, this.sinkPending - 1);
        });
    }
  }

  #startStatsTimer() {
    const interval = this.stability.statsIntervalMs;
    if (!interval || interval <= 0) return;
    if (this.statsTimer) clearInterval(this.statsTimer);
    this.statsTimer = setInterval(() => {
      if (this._endedInfo) return;
      const snap = this.stats();
      this.emit("stats", snap);
      try {
        if (typeof this.stability.onStats === "function") this.stability.onStats(snap);
      } catch {}
    }, interval);
    if (typeof this.statsTimer.unref === "function") this.statsTimer.unref();
  }

  #startWatchdog() {
    this.lastMediaAt = Date.now();
    if (!this.mediaInactivityMs || this.mediaInactivityMs <= 0) return;
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    const interval = Math.min(1000, Math.max(50, Math.floor(this.mediaInactivityMs / 2)));
    this.watchdogTimer = setInterval(() => {
      if (this.state !== "in-call" || this._endedInfo) return;
      const transportAt = Number.isFinite(this.transport?.lastReceivedAt)
        ? this.transport.lastReceivedAt
        : 0;
      const last = Math.max(this.lastMediaAt ?? 0, transportAt);
      if (Date.now() - last > this.mediaInactivityMs) {
        this.#fail(
          new AmeCallError("no media or control traffic received", { code: "NETWORK" }),
        );
      }
    }, interval);
    if (typeof this.watchdogTimer.unref === "function") this.watchdogTimer.unref();
  }

  #cleanup() {
    if (this._cleanedUp) return;
    this._cleanedUp = true;
    try { this.sendPacer?.stop(); } catch {}
    try { this.recvPacer?.stop(); } catch {}
    this.sendPacer = null;
    this.recvPacer = null;
    if (this.statsTimer) clearInterval(this.statsTimer);
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    this.statsTimer = null;
    this.watchdogTimer = null;
    if (this._signal && this._signalHandler && typeof this._signal.removeEventListener === "function") {
      try { this._signal.removeEventListener("abort", this._signalHandler); } catch {}
    }
    this._signal = null;
    this._signalHandler = null;
    try { this.sourceAbort.abort(); } catch {}
    const iterable = this._sourceIterable;
    this._sourceIterable = null;
    if (iterable && iterable !== this.audioSource && typeof iterable.return === "function") {
      try {
        const result = iterable.return();
        if (result && typeof result.catch === "function") result.catch(() => {});
      } catch {}
    }
    if (this.audioSource && typeof this.audioSource.return === "function") {
      try {
        const result = this.audioSource.return();
        if (result && typeof result.catch === "function") result.catch(() => {});
      } catch {}
    }
    try { this.audioSource?.close?.(); } catch {}
    try { this.audioSink?.close?.(); } catch {}
    try { this.encoder?.close?.(); } catch {}
    try { this.decoder?.close?.(); } catch {}
    this.sendQueue.length = 0;
    this.pendingGroupFrame = null;
  }

  #closeTransport(reason) {
    const transport = this.transport;
    if (!transport) return;
    try {
      const result = transport.close(reason);
      if (result && typeof result.catch === "function") result.catch(() => {});
    } catch {}
  }

  #finishEnded(info) {
    if (this._endedInfo) return;
    this._endedInfo = info;
    this.#cleanup();
    this.#setState("ended");
    const code = info.by === "remote" ? "CALL_REJECTED" : "ABORTED";
    this._rejectReady(
      new AmeCallError(info.reason ?? "call ended", { code }),
    );
    this.emit("ended", info);
    this._resolveEnded(info);
    this.#closeTransport(info.reason);
  }

  #fail(error) {
    if (this._endedInfo) return;
    const failure = toAmeCallError(error);
    this._endedInfo = { reason: failure.message, by: "error", error: failure };
    this.#cleanup();
    this.#setState("failed");
    this._rejectReady(failure);
    this.emit("error", failure);
    this.emit("ended", this._endedInfo);
    this._resolveEnded(this._endedInfo);
    this.#closeTransport("error");
  }

  hangup(reason = "hangup") {
    if (this._endedInfo) return Promise.resolve();
    if (this._hangupPromise) return this._hangupPromise;
    const text = typeof reason === "string" && reason.length > 0 ? reason : "hangup";
    this._hangupPromise = (async () => {
      this.#setState("ending");
      const transport = this.transport;
      if (transport) {
        let timer = null;
        try {
          await Promise.race([
            Promise.resolve().then(() => transport.close(text)),
            new Promise((resolve) => {
              timer = setTimeout(resolve, 2000);
              if (typeof timer.unref === "function") timer.unref();
            }),
          ]);
        } catch {} finally {
          if (timer) clearTimeout(timer);
        }
      }
      this.#finishEnded({ reason: text, by: "local" });
    })();
    return this._hangupPromise;
  }
}

function isRetryable(error) {
  if (error.retryable) return true;
  return error.code === "NETWORK";
}

function keepaliveFromRsp(payload, fallbackMs) {
  const value = payload?.aliveRptInterval;
  if (!Number.isFinite(value) || value <= 0) return fallbackMs;
  const ms = value < 1000 ? value * 1000 : value;
  return Math.min(3600000, Math.max(250, ms));
}

async function credentialFrom(token, callUuid) {
  try {
    const { createHmac } = await import("node:crypto");
    return new Uint8Array(
      createHmac("sha256", String(token ?? "")).update(String(callUuid ?? "")).digest(),
    );
  } catch (err) {
    throw new AmeCallError("call credential derivation failed", {
      code: "PROTOCOL",
      cause: err,
    });
  }
}

function normalizePcm(frame) {
  if (!frame || typeof frame !== "object") {
    throw new AmeCallError("PCM frame must be an object or Int16Array", {
      code: "INVALID_ARGUMENT",
    });
  }
  const samples = frame.samples ?? frame;
  if (!(samples instanceof Int16Array)) {
    throw new AmeCallError("PCM frame samples must be Int16Array", { code: "INVALID_ARGUMENT" });
  }
  if (frame.sampleRate !== undefined && frame.sampleRate !== 48000) {
    throw new AmeCallError("PCM sampleRate must be 48000", { code: "INVALID_ARGUMENT" });
  }
  if (frame.channels !== undefined && frame.channels !== 1) {
    throw new AmeCallError("PCM channels must be 1", { code: "INVALID_ARGUMENT" });
  }
  if (samples.length === 960) return samples;
  const out = new Int16Array(960);
  out.set(samples.subarray(0, 960));
  return out;
}

function rmsLevel(samples) {
  if (!samples || samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i] / 32768;
    sum += v * v;
  }
  return Math.sqrt(sum / samples.length);
}

function frameActivity(opus) {
  if (!(opus instanceof Uint8Array)) return false;
  return !(opus.length === 3 && opus[0] === 0xf8 && opus[1] === 0xff && opus[2] === 0xfe);
}
