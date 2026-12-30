// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import { randomBytes } from "node:crypto";
import { bytesToBase64 } from "../codec/bytes.mjs";
import { createCeltCodec } from "../opus/codec-factory.mjs";
import { Emitter } from "./events.mjs";
import { AmeCallError, invalidArgument, unsupportedError, wrapError } from "./errors.mjs";
import { passwordLogin, qrLogin, refreshAccessToken } from "./login.mjs";
import {
  AcquireCallRouteArgs,
  AcquireCallRouteResult,
  AcquireGroupCallRouteArgs,
  AcquireGroupCallRouteResult,
  GetAllChatMidsArgs,
  GetAllChatMidsResult,
  GetAllContactIdsResult,
  GetChatsArgs,
  GetChatsResult,
  GetContactsV3Args,
  GetContactsV3Result,
  GetGroupCallArgs,
  GetGroupCallResult,
  GetLastOpRevisionArgs,
  GetLastOpRevisionResult,
  GetProfileResult,
  SendMessageArgs,
  SendMessageResult,
  SyncArgs,
  SyncResult,
  SyncReasonArgs,
} from "./schemas.mjs";
import { StorageKeys, createMemoryStorage } from "./storage.mjs";
import { LineTransport } from "./transport.mjs";

export const kInternal = Symbol("taniline.internal");
export function getClientInternal(client) {
  return client?.[kInternal];
}

const SYNC_REASON_INITIALIZATION = 2;
const DEVICE_KINDS = new Set(["android", "android-secondary", "desktop-windows", "desktop-mac"]);
const CALL_STATES = new Set(["connecting", "ringing", "in-call", "ending", "ended", "failed"]);
const MAX_TIMER_MS = 2_147_483_647;

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertOptions(value, name) {
  if (value === undefined) return {};
  if (!isRecord(value)) throw invalidArgument(`${name}はオブジェクトが必要です`);
  return value;
}

function assertSignal(signal, name = "signal") {
  if (signal === undefined) return undefined;
  if (
    !signal
    || (typeof signal !== "object" && typeof signal !== "function")
    || typeof signal.aborted !== "boolean"
    || typeof signal.addEventListener !== "function"
    || typeof signal.removeEventListener !== "function"
  ) {
    throw invalidArgument(`${name}はAbortSignalが必要です`);
  }
  return signal;
}

function assertFiniteNonNegative(value, name, max = MAX_TIMER_MS) {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) {
    throw invalidArgument(`${name}は0以上${max}以下の有限な数値が必要です`);
  }
  return value;
}

function assertStability(value, name = "stability") {
  if (value === undefined) return {};
  if (!isRecord(value)) throw invalidArgument(`${name}はオブジェクトが必要です`);
  for (const key of [
    "jitterTargetMs",
    "jitterMinMs",
    "jitterMaxMs",
    "keepaliveMs",
    "answerTimeoutMs",
    "connectTimeoutMs",
    "statsIntervalMs",
  ]) {
    assertFiniteNonNegative(value[key], `${name}.${key}`);
  }
  if (value.preferIpv6 !== undefined && typeof value.preferIpv6 !== "boolean") {
    throw invalidArgument(`${name}.preferIpv6は真偽値が必要です`);
  }
  if (value.onStats !== undefined && typeof value.onStats !== "function") {
    throw invalidArgument(`${name}.onStatsは関数が必要です`);
  }
  if (value.retry !== undefined) {
    if (!isRecord(value.retry)) throw invalidArgument(`${name}.retryはオブジェクトが必要です`);
    if (
      value.retry.maxAttempts !== undefined
      && (!Number.isInteger(value.retry.maxAttempts) || value.retry.maxAttempts < 1 || value.retry.maxAttempts > 100)
    ) {
      throw invalidArgument(`${name}.retry.maxAttemptsは1以上100以下の整数が必要です`);
    }
    assertFiniteNonNegative(value.retry.initialDelayMs, `${name}.retry.initialDelayMs`);
    assertFiniteNonNegative(value.retry.maxDelayMs, `${name}.retry.maxDelayMs`);
  }
  return value;
}

function assertCodec(codec, name = "codec") {
  if (codec === undefined || codec === null) return codec;
  if (
    (typeof codec !== "object" && typeof codec !== "function")
    || typeof codec.createEncoder !== "function"
    || typeof codec.createDecoder !== "function"
  ) {
    throw invalidArgument(`${name}はcreateEncoderとcreateDecoderが必要です`);
  }
  return codec;
}

function safeLogger(logger) {
  if (logger === undefined || logger === null) return undefined;
  if (typeof logger !== "object" && typeof logger !== "function") {
    throw invalidArgument("loggerはオブジェクトが必要です");
  }
  const wrapped = {};
  for (const level of ["debug", "info", "warn", "error"]) {
    let method;
    try {
      method = logger[level];
    } catch {
      continue;
    }
    if (typeof method !== "function") continue;
    wrapped[level] = (...args) => {
      try {
        method.apply(logger, args);
      } catch {}
    };
  }
  return wrapped;
}

function stringOrUndefined(value) {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function finiteNumberOrNull(value) {
  if (typeof value === "bigint") {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }
  return null;
}

function parseRevision(value) {
  if (typeof value === "bigint") return value >= 0n ? value : null;
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === "string" && /^\d+$/.test(value.trim())) return BigInt(value.trim());
  return null;
}

function normalizeSessionInfo(value) {
  if (!isRecord(value)) throw invalidArgument("セッション情報はオブジェクトが必要です");
  if (typeof value.accessToken !== "string" || value.accessToken.trim() === "") {
    throw invalidArgument("accessTokenが必要です");
  }
  const sessionInfo = { accessToken: value.accessToken };
  for (const key of ["refreshToken", "mid", "loginSessionId", "certificate", "device"]) {
    if (typeof value[key] === "string" && value[key].length > 0) sessionInfo[key] = value[key];
  }
  if (typeof value.expire === "number" && Number.isFinite(value.expire)) {
    sessionInfo.expire = value.expire;
  }
  return sessionInfo;
}

function parseSessionJson(raw, code) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new AmeCallError("セッション情報をJSONとして解釈できませんでした", { code, cause: error });
  }
  if (!isRecord(parsed)) {
    throw new AmeCallError("セッション情報の形式が不正です", { code });
  }
  return parsed;
}

const sleep = (ms, signal) => new Promise((resolve) => {
  if (signal?.aborted) {
    resolve();
    return;
  }
  const delay = Math.min(MAX_TIMER_MS, Math.max(0, Number.isFinite(ms) ? ms : 0));
  let timer = null;
  const done = () => {
    if (timer !== null) clearTimeout(timer);
    try {
      signal?.removeEventListener?.("abort", done);
    } catch {}
    resolve();
  };
  timer = setTimeout(done, delay);
  timer.unref?.();
  try {
    signal?.addEventListener?.("abort", done, { once: true });
  } catch {
    done();
  }
});

function chunked(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

const ERROR_CODES = new Set([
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

function wrapExternalError(error) {
  if (error instanceof AmeCallError) return error;
  if (
    error
    && (typeof error === "object" || typeof error === "function")
    && typeof error.code === "string"
    && ERROR_CODES.has(error.code)
    && typeof error.message === "string"
    && error.message.length > 0
  ) {
    return new AmeCallError(error.message, {
      code: error.code,
      retryable: error.retryable === true,
      cause: error,
    });
  }
  return wrapError(error);
}

function midToType(mid) {
  if (mid.startsWith("r")) return 1;
  if (mid.startsWith("c")) return 2;
  if (mid.startsWith("s")) return 3;
  return 0;
}

class CallSessionProxy extends Emitter {
  #start;
  #real = null;
  #state = "connecting";
  #muted = false;
  #readyPromise;
  #endedPromise;
  #resolveEnded;
  #endedSettled = false;
  #hangupRequested = false;
  #hangupPromise = null;
  #errorEmitted = false;
  #startedAt = Date.now();

  constructor({ id, peerMid, kind, start }) {
    super();
    this.id = id;
    this.peerMid = peerMid;
    this.kind = kind;
    this.#start = start;
    this.#endedPromise = new Promise((resolve) => {
      this.#resolveEnded = resolve;
    });
    this.#readyPromise = (async () => {
      try {
        const real = await this.#start();
        if (
          !real
          || (typeof real !== "object" && typeof real !== "function")
          || typeof real.on !== "function"
          || typeof real.hangup !== "function"
          || !real.ready
          || typeof real.ready.then !== "function"
        ) {
          throw new AmeCallError("通話セッションの形式が不正です", { code: "PROTOCOL" });
        }
        this.#real = real;
        for (const event of ["state", "stats", "error", "participants"]) {
          real.on(event, (payload) => {
            if (event === "state") {
              if (!CALL_STATES.has(payload)) return;
              this.#state = payload;
              this.emit(event, payload);
              return;
            }
            if (event === "error") {
              this.#errorEmitted = true;
              this.emit(event, wrapExternalError(payload));
              return;
            }
            this.emit(event, payload);
          });
        }
        real.on("ended", (info) => this.#finishEnded(info));
        if (this.#muted) real.setMuted?.(true);
        if (this.#hangupRequested) {
          await Promise.resolve(real.hangup("local")).catch(() => {});
          throw new AmeCallError("通話開始前に切断されました", { code: "ABORTED" });
        }
        if (real.ended && typeof real.ended.then === "function") {
          await Promise.race([
            real.ready,
            Promise.resolve(real.ended).then(() => {
              throw new AmeCallError("通話開始前に終了しました", { code: "ABORTED" });
            }),
          ]);
        } else {
          await real.ready;
        }
        if (this.#endedSettled) {
          throw new AmeCallError("通話開始前に終了しました", { code: "ABORTED" });
        }
        this.#state = CALL_STATES.has(real.state) ? real.state : "in-call";
      } catch (error) {
        throw wrapExternalError(error);
      }
    })();
    this.#readyPromise.catch((error) => {
      const wrapped = wrapExternalError(error);
      if (this.#hangupRequested && this.#endedSettled && wrapped.code === "ABORTED") {
        if (this.#state !== "failed") this.#state = "ended";
        return;
      }
      this.#state = "failed";
      this.emit("state", "failed");
      if (!this.#errorEmitted) {
        this.#errorEmitted = true;
        this.emit("error", wrapped);
      }
      this.#finishEnded({ reason: "error", by: "error", error: wrapped });
    });
  }

  get state() {
    try {
      return CALL_STATES.has(this.#real?.state) ? this.#real.state : this.#state;
    } catch {
      return this.#state;
    }
  }

  get muted() {
    try {
      return typeof this.#real?.muted === "boolean" ? this.#real.muted : this.#muted;
    } catch {
      return this.#muted;
    }
  }

  get ready() {
    return this.#readyPromise;
  }

  get ended() {
    return this.#endedPromise;
  }

  setMuted(muted) {
    this.#muted = Boolean(muted);
    try {
      this.#real?.setMuted?.(this.#muted);
    } catch (error) {
      throw wrapExternalError(error);
    }
  }

  async hangup(reason) {
    if (this.#endedSettled) return;
    if (this.#hangupPromise) return this.#hangupPromise;
    const normalizedReason = typeof reason === "string" && reason.length > 0 ? reason : "local";
    this.#hangupRequested = true;
    this.#hangupPromise = (async () => {
      if (!this.#real) {
        this.#finishEnded({ reason: normalizedReason, by: "local" });
        return;
      }
      let timer = null;
      try {
        await Promise.race([
          Promise.resolve(this.#real.hangup(normalizedReason)),
          new Promise((resolve, reject) => {
            timer = setTimeout(() => {
              reject(new AmeCallError("通話の切断がタイムアウトしました", { code: "CALL_STATE" }));
            }, 10_000);
            timer.unref?.();
          }),
        ]);
        if (!this.#endedSettled) {
          this.#finishEnded({ reason: normalizedReason, by: "local" });
        }
      } catch (error) {
        if (!this.#endedSettled) {
          this.#finishEnded({ reason: normalizedReason, by: "local" });
        }
        throw wrapExternalError(error);
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
    })();
    return this.#hangupPromise;
  }

  stats() {
    try {
      if (typeof this.#real?.stats === "function") return this.#real.stats();
    } catch (error) {
      throw wrapExternalError(error);
    }
    return {
      state: this.state,
      startedAt: this.#startedAt,
      durationMs: Math.max(0, Date.now() - this.#startedAt),
      packetsSent: 0,
      packetsReceived: 0,
      packetsLost: 0,
      lossRate: 0,
      jitterMs: 0,
      jitterBufferMs: 0,
      audioLevelIn: 0,
      audioLevelOut: 0,
    };
  }

  #finishEnded(info) {
    if (this.#endedSettled) return;
    this.#endedSettled = true;
    const source = isRecord(info) ? info : {};
    const normalized = {
      reason: typeof source.reason === "string" && source.reason.length > 0 ? source.reason : "ended",
      by: ["local", "remote", "error"].includes(source.by) ? source.by : "remote",
      ...(source.error !== undefined ? { error: wrapExternalError(source.error) } : {}),
    };
    if (this.#state !== "failed") this.#state = "ended";
    this.emit("ended", normalized);
    this.#resolveEnded(normalized);
  }
}

let callModulePromise = null;
function loadCallModule() {
  if (!callModulePromise) {
    callModulePromise = import("../call/index.mjs").catch((error) => {
      callModulePromise = null;
      throw new AmeCallError("通話モジュールが組み込まれていません", {
        code: "UNSUPPORTED",
        cause: error,
      });
    });
  }
  return callModulePromise;
}

export function createClient(options = {}) {
  let storage;
  let logger;
  let device;
  let stability;
  let transport;
  let syncEnabled = true;
  let syncPollMs = 1000;
  let syncLongPollMs = 150_000;
  let clientCodec;
  try {
    const opts = assertOptions(options, "options");
    storage = opts.storage ?? createMemoryStorage();
    if (
      !storage
      || (typeof storage !== "object" && typeof storage !== "function")
      || typeof storage.get !== "function"
      || typeof storage.set !== "function"
      || typeof storage.delete !== "function"
    ) {
      throw invalidArgument("storageはget、set、deleteが必要です");
    }
    logger = safeLogger(opts.logger);
    device = opts.device ?? "android-secondary";
    if (!DEVICE_KINDS.has(device)) {
      throw invalidArgument(`未知の端末種別です: ${String(device)}`);
    }
    stability = assertStability(opts.stability);
    if (opts.endpoint !== undefined && (typeof opts.endpoint !== "string" || opts.endpoint.trim() === "")) {
      throw invalidArgument("endpointは空でない文字列が必要です");
    }
    if (opts.version !== undefined && (typeof opts.version !== "string" || opts.version.trim() === "")) {
      throw invalidArgument("versionは空でない文字列が必要です");
    }
    if (opts.fetch !== undefined && typeof opts.fetch !== "function") {
      throw invalidArgument("fetchは関数が必要です");
    }
    if (opts.sync !== undefined && typeof opts.sync !== "boolean") {
      throw invalidArgument("syncは真偽値が必要です");
    }
    assertFiniteNonNegative(opts.timeoutMs, "timeoutMs");
    assertFiniteNonNegative(opts.syncPollMs, "syncPollMs");
    assertFiniteNonNegative(opts.syncLongPollMs, "syncLongPollMs");
    clientCodec = assertCodec(opts.codec);
    syncEnabled = opts.sync !== false;
    syncPollMs = opts.syncPollMs ?? 1000;
    syncLongPollMs = opts.syncLongPollMs ?? 150_000;
    transport = new LineTransport({
      fetch: opts.fetch,
      endpoint: opts.endpoint,
      device,
      version: opts.version,
      logger,
      timeoutMs: opts.timeoutMs,
    });
    options = opts;
  } catch (error) {
    if (error instanceof AmeCallError) throw error;
    throw invalidArgument("クライアント設定が不正です");
  }
  const emitter = new Emitter();
  let state = "created";
  let profile = null;
  let session = null;
  let friendsCache = null;
  let chatsCache = null;
  let friendsGeneration = 0;
  let chatsGeneration = 0;
  let syncAbort = null;
  let syncState = { revision: 0n, globalRev: 0n, individualRev: 0n };
  let activeSession = null;
  let authGeneration = 0;
  let closePromise = null;
  let deviceIdPromise = null;
  const incomingCalls = new Map();
  const consumedIncomingIds = new Set();
  const seenIncomingCallIds = new Set();

  function rememberConsumedIncoming(id) {
    consumedIncomingIds.delete(id);
    consumedIncomingIds.add(id);
    while (consumedIncomingIds.size > 256) {
      consumedIncomingIds.delete(consumedIncomingIds.values().next().value);
    }
  }

  function clearIncomingTimer(internal) {
    if (internal?.timer) {
      clearTimeout(internal.timer);
      internal.timer = null;
    }
  }

  function deleteIncoming(id, remember = false) {
    const internal = incomingCalls.get(id);
    if (!internal) return null;
    incomingCalls.delete(id);
    clearIncomingTimer(internal);
    if (remember) rememberConsumedIncoming(id);
    return internal;
  }

  function armIncomingTimer(internal) {
    clearIncomingTimer(internal);
    const remaining = Math.max(0, internal.expiresAt - Date.now());
    internal.timer = setTimeout(() => {
      internal.timer = null;
      if (incomingCalls.get(internal.id) !== internal || internal.consumed) return;
      incomingCalls.delete(internal.id);
      if (state !== "closed") {
        emitter.emit("call:cancel", {
          id: internal.id,
          from: internal.callerMid,
          reason: "timeout",
        });
      }
    }, Math.min(MAX_TIMER_MS, remaining));
    internal.timer.unref?.();
  }

  async function persistSession() {
    if (!session?.accessToken) return;
    await storage.set(StorageKeys.session, JSON.stringify({ ...session, device }));
  }

  transport.onTokenRotated = (token) => {
    if (session && typeof token === "string" && token.length > 0 && state !== "closed") {
      session.accessToken = token;
      persistSession().catch(() => {});
    }
  };
  transport.refreshHandler = async () => {
    if (state === "closed" || !session?.refreshToken) {
      throw new AmeCallError("refreshTokenがありません", { code: "AUTH" });
    }
    const generation = authGeneration;
    const currentSession = session;
    const refreshed = await refreshAccessToken(transport, currentSession.refreshToken);
    if (state === "closed" || generation !== authGeneration || session !== currentSession) {
      throw new AmeCallError("セッションが終了しています", { code: "AUTH" });
    }
    session = normalizeSessionInfo({ ...currentSession, ...refreshed });
    transport.accessToken = session.accessToken;
    await persistSession();
  };

  async function deviceId() {
    if (!deviceIdPromise) {
      deviceIdPromise = (async () => {
        let id = await storage.get(StorageKeys.deviceId);
        if (typeof id !== "string" || id.length === 0) {
          id = bytesToBase64(new Uint8Array(randomBytes(32)));
          await storage.set(StorageKeys.deviceId, id);
        }
        return id;
      })().catch((error) => {
        deviceIdPromise = null;
        throw wrapError(error);
      });
    }
    return deviceIdPromise;
  }

  function requireReady() {
    if (state === "closed") throw new AmeCallError("クライアントは閉じています", { code: "CALL_STATE" });
    if (state !== "ready" && state !== "reconnecting") {
      throw new AmeCallError("ログインが完了していません", { code: "AUTH" });
    }
  }

  async function fetchProfile(signal) {
    const result = await transport.rpc({
      path: "/S4", method: "getProfile",
      argsSchema: SyncReasonArgs, args: { syncReason: SYNC_REASON_INITIALIZATION },
      resultSchema: GetProfileResult, idempotent: true, signal,
    });
    if (!isRecord(result) || typeof result.mid !== "string" || result.mid.length === 0) {
      throw new AmeCallError("プロフィールを取得できませんでした", { code: "PROTOCOL" });
    }
    profile = {
      ...result,
      displayName: typeof result.displayName === "string" ? result.displayName : undefined,
      statusMessage: typeof result.statusMessage === "string" ? result.statusMessage : undefined,
      thumbnailUrl: typeof result.thumbnailUrl === "string" ? result.thumbnailUrl : undefined,
      picturePath: typeof result.picturePath === "string" ? result.picturePath : undefined,
    };
    return profile;
  }

  function assertAuthCurrent(generation) {
    if (generation !== authGeneration || state === "closed") {
      throw new AmeCallError("ログインが中断されました", { code: "ABORTED" });
    }
  }

  async function finishLogin(sessionInfo, signal, generation) {
    assertAuthCurrent(generation);
    const normalized = normalizeSessionInfo(sessionInfo);
    if (normalized.device && normalized.device !== device) {
      throw new AmeCallError("保存済みトークンの端末種別が一致しません", { code: "AUTH" });
    }
    session = normalized;
    transport.accessToken = normalized.accessToken;
    let me = null;
    let persisted = false;
    try {
      me = await fetchProfile(signal);
      assertAuthCurrent(generation);
      if (normalized.mid && normalized.mid !== me.mid) {
        logger?.warn?.("ログイン応答のmidとプロフィールのmidが一致しません");
      }
      await persistSession();
      persisted = true;
      assertAuthCurrent(generation);
    } catch (error) {
      if (session === normalized) {
        session = null;
        transport.accessToken = null;
      }
      if (me && profile === me) profile = null;
      if (persisted && generation !== authGeneration) {
        await storage.delete(StorageKeys.session).catch(() => {});
      }
      throw wrapError(error);
    }
    state = "ready";
    const result = { mid: me.mid, displayName: me.displayName, device };
    startSync();
    emitter.emit("ready", result);
    return result;
  }

  async function beginAuth(fn) {
    if (state === "closed") throw new AmeCallError("クライアントは閉じています", { code: "CALL_STATE" });
    if (state === "authenticating") throw new AmeCallError("ログイン処理中です", { code: "CALL_STATE" });
    if (state === "ready" || state === "reconnecting") {
      throw new AmeCallError("すでにログインしています", { code: "CALL_STATE" });
    }
    const generation = ++authGeneration;
    state = "authenticating";
    try {
      return await fn(generation);
    } catch (error) {
      if (generation === authGeneration && state === "authenticating") state = "failed";
      throw wrapError(error);
    }
  }

  function parseIncomingOperation(op) {
    let param3 = {};
    if (typeof op.param3 === "string" && op.param3.length > 0) {
      try {
        const parsed = JSON.parse(op.param3);
        if (isRecord(parsed)) param3 = parsed;
      } catch {
        logger?.warn?.("着信operationのparam3をJSONとして解釈できませんでした");
      }
    } else if (isRecord(op.param3)) {
      param3 = op.param3;
    }
    const param1IsMid = typeof op.param1 === "string" && /^u[0-9a-f]{32}$/i.test(op.param1);
    const callerMid = stringOrUndefined(param1IsMid ? op.param1 : op.param2);
    const token = stringOrUndefined(param1IsMid ? op.param2 : undefined);
    const rawCallId = param3.vs ?? (param1IsMid ? undefined : op.param1);
    const callId = typeof rawCallId === "string" && rawCallId.length > 0
      ? rawCallId
      : typeof rawCallId === "number" || typeof rawCallId === "bigint"
        ? String(rawCallId)
        : undefined;
    const kind = stringOrUndefined(param3.k);
    return { param3, callerMid, token, callId, kind };
  }

  function handleOperation(op) {
    if (op.type === 50) {
      const { param3, callerMid, token, callId, kind } = parseIncomingOperation(op);
      if (!callerMid) return;
      if (kind && kind !== "CA") {
        emitter.emit("error", unsupportedError(`未対応の着信種別です: ${kind}`));
        return;
      }
      if (callId) {
        if (seenIncomingCallIds.has(callId)) return;
        seenIncomingCallIds.add(callId);
        while (seenIncomingCallIds.size > 512) {
          seenIncomingCallIds.delete(seenIncomingCallIds.values().next().value);
        }
      }
      const id = bytesToBase64(new Uint8Array(randomBytes(16)))
        .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
      const receivedAt = Date.now();
      const created = finiteNumberOrNull(op.createdTime);
      const createdAt = created !== null && created > 0 ? created : receivedAt;
      const port = finiteNumberOrNull(param3.p);
      const expireMs = stability.answerTimeoutMs ?? 60_000;
      const internal = {
        id,
        callId,
        callerMid,
        localMid: profile?.mid,
        createdAt,
        receivedAt,
        expiresAt: Math.min(receivedAt + expireMs, createdAt + expireMs),
        timer: null,
        route: {
          voipAddress: stringOrUndefined(param3.h),
          voipAddress6: stringOrUndefined(param3.hv6),
          voipUdpPort: port !== null && Number.isInteger(port) && port >= 1 && port <= 65_535
            ? port
            : undefined,
          commParam: typeof param3.vc === "string" ? param3.vc : JSON.stringify(param3.vc ?? {}),
          fromToken: stringOrUndefined(param3.n) ?? token,
          fromZone: stringOrUndefined(param3.vfz),
          toZone: stringOrUndefined(param3.vtz),
          toMid: profile?.mid,
        },
        credential: null,
        rawParams: { param1: op.param1, param2: op.param2, param3 },
        consumed: false,
      };
      incomingCalls.set(id, internal);
      armIncomingTimer(internal);
      emitter.emit("call:incoming", { id, from: callerMid, kind: "audio", receivedAt });
      return;
    }
    if (op.type === 51) {
      const { callerMid, callId } = parseIncomingOperation(op);
      let matchedId = null;
      for (const [id, internal] of incomingCalls) {
        const matched = callId
          ? internal.callId === callId
          : callerMid !== undefined && internal.callerMid === callerMid;
        if (matched) {
          matchedId = id;
          deleteIncoming(id, true);
          break;
        }
      }
      emitter.emit("call:cancel", {
        id: matchedId ?? callId ?? stringOrUndefined(op.param1) ?? "",
        from: callerMid ?? "",
        reason: "cancelled",
      });
      return;
    }
    if ((op.type === 26 || op.type === 25) && isRecord(op.message)) {
      const message = op.message;
      if (
        typeof message.text === "string"
        && message.text.length > 0
        && (message.contentType === 0 || message.contentType === undefined)
      ) {
        const sent = finiteNumberOrNull(message.createdTime);
        emitter.emit("message", {
          id: typeof message.id === "string"
            ? message.id
            : typeof message.id === "number" || typeof message.id === "bigint"
              ? String(message.id)
              : "",
          from: stringOrUndefined(message.from) ?? "",
          to: stringOrUndefined(message.to) ?? "",
          text: message.text,
          sentAt: sent !== null && sent > 0 ? sent : Date.now(),
        });
      } else if (Array.isArray(message.chunks) && message.chunks.length > 0) {
        logger?.warn?.("E2EEメッセージを受信しましたが復号は未対応です");
      }
    }
  }

  async function loadSyncState(signal) {
    try {
      const raw = await storage.get(StorageKeys.sync);
      if (typeof raw === "string" && raw.length > 0) {
        const parsed = JSON.parse(raw);
        if (isRecord(parsed)) {
          const revision = parseRevision(parsed.revision ?? 0);
          const globalRev = parseRevision(parsed.globalRev ?? 0);
          const individualRev = parseRevision(parsed.individualRev ?? 0);
          if (revision !== null && globalRev !== null && individualRev !== null) {
            syncState = { revision, globalRev, individualRev };
            return;
          }
        }
      }
    } catch {}
    const revision = await transport.rpc({
      path: "/S4", method: "getLastOpRevision",
      argsSchema: GetLastOpRevisionArgs, args: {},
      resultSchema: GetLastOpRevisionResult, idempotent: true, signal,
    });
    const parsedRevision = parseRevision(revision);
    if (parsedRevision === null) {
      throw new AmeCallError("最終revisionを取得できませんでした", { code: "PROTOCOL" });
    }
    syncState.revision = parsedRevision;
  }

  async function persistSyncState() {
    await storage.set(StorageKeys.sync, JSON.stringify({
      revision: syncState.revision.toString(),
      globalRev: syncState.globalRev.toString(),
      individualRev: syncState.individualRev.toString(),
    }));
  }

  function startSync() {
    if (!syncEnabled || syncAbort) return;
    const controller = new AbortController();
    syncAbort = controller;
    const { signal } = controller;
    (async () => {
      let attempt = 0;
      let syncLoaded = false;
      try {
        while (!signal.aborted && state !== "closed") {
          try {
            if (!syncLoaded) {
              await loadSyncState(signal);
              syncLoaded = true;
            }
            const result = await transport.rpc({
              path: "/SYNC4", method: "sync",
              argsSchema: SyncArgs,
              args: {
                request: {
                  lastRevision: syncState.revision,
                  count: 100,
                  lastGlobalRevision: syncState.globalRev,
                  lastIndividualRevision: syncState.individualRev,
                  fullSyncRequestReason: 0,
                },
              },
              resultSchema: SyncResult,
              signal,
              longPollMs: syncLongPollMs,
            });
            if (signal.aborted || state === "closed") break;
            if (result !== null && result !== undefined && !isRecord(result)) {
              throw new AmeCallError("sync応答の形式が不正です", { code: "PROTOCOL" });
            }
            const operationResponse = result?.operationResponse;
            if (operationResponse !== undefined && operationResponse !== null && !isRecord(operationResponse)) {
              throw new AmeCallError("sync応答の形式が不正です", { code: "PROTOCOL" });
            }
            const operations = operationResponse?.operations ?? [];
            if (!Array.isArray(operations)) {
              throw new AmeCallError("sync応答のoperationsが配列ではありません", { code: "PROTOCOL" });
            }
            if (attempt > 0) {
              const reconnectAttempt = attempt;
              attempt = 0;
              if (state === "reconnecting") state = "ready";
              emitter.emit("reconnect", { attempt: reconnectAttempt });
            }
            let advanced = false;
            for (const op of operations) {
              if (!isRecord(op)) continue;
              const revision = parseRevision(op.revision);
              if (revision === null) {
                logger?.warn?.("revisionが不正なoperationを無視しました");
                continue;
              }
              if (revision <= syncState.revision) continue;
              syncState.revision = revision;
              advanced = true;
              try {
                handleOperation(op);
              } catch (error) {
                emitter.emit("error", wrapError(error));
              }
            }
            if (advanced) persistSyncState().catch(() => {});
            if (!operationResponse?.hasMoreOps || !advanced) {
              await sleep(Math.max(10, syncPollMs), signal);
            }
          } catch (error) {
            if (signal.aborted || state === "closed") break;
            const wrapped = wrapError(error, "NETWORK");
            if (wrapped.code === "AUTH") {
              state = "failed";
              emitter.emit("error", wrapped);
              emitter.emit("disconnect", { reason: wrapped.message, willReconnect: false });
              break;
            }
            if (wrapped.code === "ABORTED") break;
            attempt++;
            if (state === "ready") state = "reconnecting";
            emitter.emit("disconnect", { reason: wrapped.message, willReconnect: true, attempt });
            const delay = Math.min(30_000, 1000 * 2 ** Math.min(attempt - 1, 5))
              + Math.floor(Math.random() * 500);
            await sleep(delay, signal);
          }
        }
      } finally {
        if (syncAbort === controller) syncAbort = null;
      }
    })().catch((error) => {
      if (!signal.aborted && state !== "closed") {
        emitter.emit("error", wrapError(error, "NETWORK"));
      }
    });
  }

  async function acquireRoute(to) {
    const devname = device.startsWith("android") ? "Android"
      : device === "desktop-windows" ? "Windows" : "Mac";
    const route = await transport.rpc({
      path: "/V4", method: "acquireCallRoute",
      argsSchema: AcquireCallRouteArgs,
      args: { to, callType: 1, fromEnvInfo: { devname } },
      resultSchema: AcquireCallRouteResult,
    });
    if (!isRecord(route)) throw new AmeCallError("通話routeを取得できませんでした", { code: "PROTOCOL" });
    if (route.fakeCall) {
      throw new AmeCallError("相手を呼び出せないrouteが返されました", { code: "CALL_REJECTED" });
    }
    return route;
  }

  async function acquireGroupRoute(chatMid) {
    const groupCall = await transport.rpc({
      path: "/V4", method: "getGroupCall",
      argsSchema: GetGroupCallArgs, args: { chatMid },
      resultSchema: GetGroupCallResult, idempotent: true,
    }).catch(() => null);
    const route = await transport.rpc({
      path: "/V4", method: "acquireGroupCallRoute",
      argsSchema: AcquireGroupCallRouteArgs,
      args: {
        chatMid,
        mediaType: 1,
        isInitialHost: !groupCall?.online,
        capabilities: ["AUDIO", "VIDEO"],
      },
      resultSchema: AcquireGroupCallRouteResult,
    });
    if (!isRecord(route)) throw new AmeCallError("グループ通話routeを取得できませんでした", { code: "PROTOCOL" });
    return route;
  }

  function validateCallOptions(callOptions) {
    const opts = assertOptions(callOptions, "callOptions");
    const audioMode = opts.audioMode ?? "pcm";
    if (audioMode !== "pcm" && audioMode !== "opus") {
      throw invalidArgument("audioModeはpcmまたはopusが必要です");
    }
    const source = opts.audioSource;
    if (
      !source
      || (typeof source !== "object" && typeof source !== "function")
      || (
        typeof source.frames !== "function"
        && typeof source.packets !== "function"
        && typeof source[Symbol.asyncIterator] !== "function"
      )
    ) {
      throw invalidArgument("audioSourceが必要です");
    }
    const sink = opts.audioSink;
    if (
      !sink
      || (typeof sink !== "function" && typeof sink.write !== "function")
    ) {
      throw invalidArgument("audioSinkが必要です");
    }
    if (
      opts.bitrate !== undefined
      && (typeof opts.bitrate !== "number" || !Number.isFinite(opts.bitrate) || opts.bitrate <= 0 || opts.bitrate > 512_000)
    ) {
      throw invalidArgument("bitrateは0より大きく512000以下の有限な数値が必要です");
    }
    if (opts.emitLostPackets !== undefined && typeof opts.emitLostPackets !== "boolean") {
      throw invalidArgument("emitLostPacketsは真偽値が必要です");
    }
    assertSignal(opts.signal);
    if (opts.signal?.aborted) {
      throw new AmeCallError("操作が中断されました", { code: "ABORTED" });
    }
    assertStability(opts.stability, "callOptions.stability");
    const codec = assertCodec(opts.codec ?? clientCodec, "callOptions.codec");
    return { opts, audioMode, codec };
  }

  function startCallSession(kind, peerMid, callOptions, incoming) {
    requireReady();
    if (typeof peerMid !== "string" || peerMid.trim() === "") {
      throw invalidArgument(kind === "group" ? "chatMidが必要です" : "相手のMIDが必要です");
    }
    let validated;
    try {
      validated = validateCallOptions(callOptions);
    } catch (error) {
      if (error instanceof AmeCallError) throw error;
      throw invalidArgument("通話オプションが不正です");
    }
    if (activeSession && !["ended", "failed"].includes(activeSession.state)) {
      throw new AmeCallError("通話中です", { code: "CALL_STATE" });
    }
    if (kind === "direct" && !incoming && peerMid === profile?.mid) {
      throw invalidArgument("自分自身へは発信できません");
    }
    const { opts, audioMode, codec } = validated;
    const id = bytesToBase64(new Uint8Array(randomBytes(12)));
    let proxy;
    try {
      proxy = new CallSessionProxy({
        id,
        peerMid,
        kind,
        start: async () => {
          const mod = await loadCallModule();
          const base = {
            id,
            localMid: profile?.mid,
            peerMid,
            audioSource: opts.audioSource,
            audioSink: opts.audioSink,
            audioMode,
            codec: codec ?? (audioMode === "pcm" ? createCeltCodec() : null),
            bitrate: opts.bitrate,
            emitLostPackets: opts.emitLostPackets,
            stability: opts.stability,
            stabilityBase: stability,
            signal: opts.signal,
            logger,
          };
          if (kind === "group") {
            if (typeof mod.joinGroupCall !== "function") {
              throw unsupportedError("通話モジュールにjoinGroupCallがありません");
            }
            return mod.joinGroupCall({
              ...base,
              chatMid: peerMid,
              acquireGroupRoute: () => acquireGroupRoute(peerMid),
            });
          }
          if (incoming) {
            if (typeof mod.answerCall !== "function") {
              throw unsupportedError("通話モジュールにanswerCallがありません");
            }
            return mod.answerCall({
              ...base,
              incoming,
              deviceId: await deviceId(),
            });
          }
          const startFn = mod.startCall ?? mod.call;
          if (typeof startFn !== "function") {
            throw unsupportedError("通話モジュールにstartCallがありません");
          }
          return startFn({ ...base, acquireRoute: () => acquireRoute(peerMid) });
        },
      });
    } catch (error) {
      throw wrapError(error);
    }
    activeSession = proxy;
    proxy.ended.then(() => {
      if (activeSession === proxy) activeSession = null;
    });
    return proxy;
  }

  const client = {
    get state() {
      return state;
    },
    get mid() {
      return profile?.mid ?? session?.mid ?? null;
    },
    on(event, handler) {
      emitter.on(event, handler);
      return client;
    },
    once(event, handler) {
      emitter.once(event, handler);
      return client;
    },
    off(event, handler) {
      emitter.off(event, handler);
      return client;
    },

    async loginWithQR(loginOptions) {
      let opts;
      try {
        opts = assertOptions(loginOptions, "loginOptions");
        if (typeof opts.onQr !== "function") throw invalidArgument("onQrが必要です");
        if (opts.onPin !== undefined && typeof opts.onPin !== "function") {
          throw invalidArgument("onPinは関数が必要です");
        }
        assertSignal(opts.signal);
      } catch (error) {
        if (error instanceof AmeCallError) throw error;
        throw invalidArgument("ログインオプションが不正です");
      }
      return beginAuth(async (generation) => {
        const sessionInfo = await qrLogin(transport, storage, {
          onQr: opts.onQr,
          onPin: opts.onPin,
          signal: opts.signal,
          logger,
          persistQrPrivateKey: opts.persistQrPrivateKey === true,
        });
        return finishLogin(sessionInfo, opts.signal, generation);
      });
    },

    async loginWithPassword(loginOptions) {
      let opts;
      try {
        opts = assertOptions(loginOptions, "loginOptions");
        if (typeof opts.email !== "string" || opts.email.trim() === "") {
          throw invalidArgument("emailが必要です");
        }
        if (typeof opts.password !== "string" || opts.password.length === 0) {
          throw invalidArgument("passwordが必要です");
        }
        if (opts.onPin !== undefined && typeof opts.onPin !== "function") {
          throw invalidArgument("onPinは関数が必要です");
        }
        assertSignal(opts.signal);
      } catch (error) {
        if (error instanceof AmeCallError) throw error;
        throw invalidArgument("ログインオプションが不正です");
      }
      return beginAuth(async (generation) => {
        const sessionInfo = await passwordLogin(transport, storage, {
          email: opts.email,
          password: opts.password,
          pincode: opts.pincode,
          onPin: opts.onPin,
          signal: opts.signal,
          logger,
        });
        return finishLogin(sessionInfo, opts.signal, generation);
      });
    },

    async loginWithAuthToken(token, loginOptions) {
      let opts;
      let explicitSession = null;
      try {
        opts = assertOptions(loginOptions, "loginOptions");
        assertSignal(opts.signal);
        if (token !== undefined && token !== null && token !== "") {
          if (typeof token === "string" && token.trim().startsWith("{")) {
            explicitSession = parseSessionJson(token, "INVALID_ARGUMENT");
          } else if (isRecord(token)) {
            explicitSession = token;
          } else if (typeof token === "string" && token.trim() !== "") {
            explicitSession = { accessToken: token };
          } else {
            throw invalidArgument("accessTokenが必要です");
          }
          explicitSession = normalizeSessionInfo(explicitSession);
          if (explicitSession.device && explicitSession.device !== device) {
            throw new AmeCallError("保存済みトークンの端末種別が一致しません", { code: "AUTH" });
          }
        }
      } catch (error) {
        if (error instanceof AmeCallError) throw error;
        throw invalidArgument("ログインオプションが不正です");
      }
      return beginAuth(async (generation) => {
        let sessionInfo = explicitSession;
        if (!sessionInfo) {
          const raw = await storage.get(StorageKeys.session);
          if (typeof raw !== "string" || raw.length === 0) {
            throw new AmeCallError("保存済みセッションがありません", { code: "AUTH" });
          }
          sessionInfo = parseSessionJson(raw, "AUTH");
          try {
            sessionInfo = normalizeSessionInfo(sessionInfo);
          } catch (error) {
            throw new AmeCallError("保存済みセッションが不正です", { code: "AUTH", cause: error });
          }
          if (sessionInfo.device && sessionInfo.device !== device) {
            throw new AmeCallError("保存済みトークンの端末種別が一致しません", { code: "AUTH" });
          }
        }
        return finishLogin(sessionInfo, opts.signal, generation);
      });
    },

    async restoreSession() {
      if (state === "ready" || state === "reconnecting") return true;
      if (state === "closed") {
        throw new AmeCallError("クライアントは閉じています", { code: "CALL_STATE" });
      }
      if (state === "authenticating") {
        throw new AmeCallError("ログイン処理中です", { code: "CALL_STATE" });
      }
      let raw;
      try {
        raw = await storage.get(StorageKeys.session);
      } catch (error) {
        throw wrapError(error);
      }
      if (typeof raw !== "string" || raw.length === 0) return false;
      try {
        await client.loginWithAuthToken();
        return true;
      } catch (error) {
        const wrapped = wrapError(error);
        if (wrapped.code === "AUTH") {
          await storage.delete(StorageKeys.session).catch(() => {});
          if (state === "failed") state = "created";
          return false;
        }
        throw wrapped;
      }
    },

    async logout(logoutOptions) {
      let opts;
      try {
        opts = assertOptions(logoutOptions, "logoutOptions");
        if (opts.clearStorage !== undefined && typeof opts.clearStorage !== "boolean") {
          throw invalidArgument("clearStorageは真偽値が必要です");
        }
      } catch (error) {
        if (error instanceof AmeCallError) throw error;
        throw invalidArgument("ログアウトオプションが不正です");
      }
      authGeneration++;
      session = null;
      profile = null;
      friendsCache = null;
      chatsCache = null;
      transport.accessToken = null;
      let failure = null;
      try {
        await client.close();
      } catch (error) {
        failure = wrapError(error);
      }
      if (opts.clearStorage !== false) {
        try {
          await storage.delete(StorageKeys.session);
          await storage.delete(StorageKeys.sync);
        } catch (error) {
          failure ??= wrapError(error);
        }
      }
      if (failure) throw failure;
    },

    async close() {
      if (closePromise) return closePromise;
      authGeneration++;
      state = "closed";
      syncAbort?.abort();
      syncAbort = null;
      for (const internal of incomingCalls.values()) clearIncomingTimer(internal);
      incomingCalls.clear();
      friendsCache = null;
      chatsCache = null;
      closePromise = (async () => {
        if (activeSession && !["ended", "failed"].includes(activeSession.state)) {
          await activeSession.hangup("closed").catch(() => {});
        }
      })();
      return closePromise;
    },

    async getProfile() {
      try {
        requireReady();
        const me = profile ?? await fetchProfile();
        return {
          mid: me.mid,
          displayName: me.displayName ?? "",
          ...(me.statusMessage ? { statusMessage: me.statusMessage } : {}),
          ...(me.thumbnailUrl ? { pictureUrl: me.thumbnailUrl } : {}),
          ...(me.picturePath ? { picturePath: me.picturePath } : {}),
        };
      } catch (error) {
        throw wrapError(error);
      }
    },

    async getFriends(friendOptions) {
      try {
        requireReady();
        const opts = assertOptions(friendOptions, "friendOptions");
        if (opts.refresh !== undefined && typeof opts.refresh !== "boolean") {
          throw invalidArgument("refreshは真偽値が必要です");
        }
        if (friendsCache && !opts.refresh) return friendsCache.map((friend) => ({ ...friend }));
        const generation = ++friendsGeneration;
        const rawIds = await transport.rpc({
          path: "/S4", method: "getAllContactIds",
          argsSchema: SyncReasonArgs, args: { syncReason: SYNC_REASON_INITIALIZATION },
          resultSchema: GetAllContactIdsResult, idempotent: true,
        });
        if (rawIds !== null && rawIds !== undefined && !Array.isArray(rawIds)) {
          throw new AmeCallError("友だち一覧の形式が不正です", { code: "PROTOCOL" });
        }
        const ids = [...new Set((rawIds ?? []).filter(
          (mid) => typeof mid === "string" && mid.length > 0,
        ))];
        const friends = [];
        for (const chunk of chunked(ids, 50)) {
          const result = await transport.rpc({
            path: "/RE4", method: "getContactsV3",
            argsSchema: GetContactsV3Args,
            args: {
              request: {
                targetUsers: chunk.map((mid) => ({ targetUserMid: mid })),
                syncReason: SYNC_REASON_INITIALIZATION,
                checkUserStatusStrictly: false,
              },
            },
            resultSchema: GetContactsV3Result, idempotent: true,
          });
          const responses = result?.responses ?? [];
          if (!Array.isArray(responses)) {
            throw new AmeCallError("友だち詳細の形式が不正です", { code: "PROTOCOL" });
          }
          for (const response of responses) {
            if (!isRecord(response) || typeof response.targetUserMid !== "string" || response.targetUserMid.length === 0) {
              continue;
            }
            const detail = isRecord(response.targetProfileDetail) ? response.targetProfileDetail : {};
            const statusMessage = typeof detail.statusMessage === "string"
              ? detail.statusMessage
              : isRecord(detail.statusMessage) && typeof detail.statusMessage.content === "string"
                ? detail.statusMessage.content
                : undefined;
            friends.push({
              mid: response.targetUserMid,
              displayName: typeof detail.profileName === "string" ? detail.profileName : "",
              ...(statusMessage ? { statusMessage } : {}),
              ...(typeof detail.picturePath === "string" && detail.picturePath ? { picturePath: detail.picturePath } : {}),
            });
          }
        }
        if (generation === friendsGeneration && state !== "closed") friendsCache = friends;
        return friends.map((friend) => ({ ...friend }));
      } catch (error) {
        throw wrapError(error);
      }
    },

    async getChats(chatOptions) {
      try {
        requireReady();
        const opts = assertOptions(chatOptions, "chatOptions");
        if (opts.refresh !== undefined && typeof opts.refresh !== "boolean") {
          throw invalidArgument("refreshは真偽値が必要です");
        }
        if (chatsCache && !opts.refresh) {
          return chatsCache.map((chat) => ({
            ...chat,
            ...(chat.memberMids ? { memberMids: [...chat.memberMids] } : {}),
          }));
        }
        const generation = ++chatsGeneration;
        const all = await transport.rpc({
          path: "/S4", method: "getAllChatMids",
          argsSchema: GetAllChatMidsArgs,
          args: {
            request: { withMemberChats: true, withInvitedChats: false },
            syncReason: SYNC_REASON_INITIALIZATION,
          },
          resultSchema: GetAllChatMidsResult, idempotent: true,
        });
        if (all !== null && all !== undefined && !isRecord(all)) {
          throw new AmeCallError("チャット一覧の形式が不正です", { code: "PROTOCOL" });
        }
        const rawMids = all?.memberChatMids ?? [];
        if (!Array.isArray(rawMids)) {
          throw new AmeCallError("チャット一覧の形式が不正です", { code: "PROTOCOL" });
        }
        const mids = [...new Set(rawMids.filter(
          (mid) => typeof mid === "string" && mid.length > 0,
        ))];
        const chats = [];
        for (const chunk of chunked(mids, 50)) {
          const result = await transport.rpc({
            path: "/S4", method: "getChats",
            argsSchema: GetChatsArgs,
            args: {
              request: { chatMids: chunk, withMembers: true, withInvitees: false },
              syncReason: SYNC_REASON_INITIALIZATION,
            },
            resultSchema: GetChatsResult, idempotent: true,
          });
          const rawChats = result?.chats ?? [];
          if (!Array.isArray(rawChats)) {
            throw new AmeCallError("チャット詳細の形式が不正です", { code: "PROTOCOL" });
          }
          for (const chat of rawChats) {
            if (!isRecord(chat) || typeof chat.chatMid !== "string" || chat.chatMid.length === 0) {
              continue;
            }
            const rawMembers = isRecord(chat.extra) && isRecord(chat.extra.groupExtra)
              ? chat.extra.groupExtra.memberMids
              : undefined;
            const memberMids = Array.isArray(rawMembers)
              ? rawMembers.filter((mid) => typeof mid === "string" && mid.length > 0)
              : isRecord(rawMembers)
                ? Object.keys(rawMembers)
                : undefined;
            chats.push({
              mid: chat.chatMid,
              kind: chat.type === 0 ? "group" : chat.type === 1 ? "room" : chat.type === 2 ? "direct" : "unknown",
              ...(typeof chat.chatName === "string" && chat.chatName ? { title: chat.chatName } : {}),
              ...(memberMids ? { memberMids } : {}),
            });
          }
        }
        if (generation === chatsGeneration && state !== "closed") chatsCache = chats;
        return chats.map((chat) => ({
          ...chat,
          ...(chat.memberMids ? { memberMids: [...chat.memberMids] } : {}),
        }));
      } catch (error) {
        throw wrapError(error);
      }
    },

    async sendText(to, text, sendOptions) {
      try {
        requireReady();
        if (typeof to !== "string" || to.trim() === "") throw invalidArgument("送信先が必要です");
        if (typeof text !== "string" || text.trim() === "") throw invalidArgument("本文が空です");
        const opts = assertOptions(sendOptions, "sendOptions");
        assertSignal(opts.signal);
        const result = await transport.rpc({
          path: "/S4", method: "sendMessage",
          argsSchema: SendMessageArgs,
          args: {
            seq: transport.nextReqSeq("sendMessage"),
            message: {
              from: profile?.mid,
              to,
              toType: midToType(to),
              text,
              contentType: 0,
            },
          },
          resultSchema: SendMessageResult,
          signal: opts.signal,
        });
        const sent = finiteNumberOrNull(isRecord(result) ? result.createdTime : undefined);
        return {
          id: isRecord(result) && typeof result.id === "string"
            ? result.id
            : isRecord(result) && (typeof result.id === "number" || typeof result.id === "bigint")
              ? String(result.id)
              : "",
          to,
          sentAt: sent !== null && sent > 0 ? sent : Date.now(),
        };
      } catch (error) {
        throw wrapError(error);
      }
    },

    call(to, callOptions) {
      return startCallSession("direct", to, callOptions, null);
    },

    answerCall(event, callOptions) {
      requireReady();
      if (!isRecord(event) || typeof event.id !== "string" || event.id.length === 0) {
        throw invalidArgument("着信イベントが必要です");
      }
      const internal = incomingCalls.get(event.id);
      if (!internal) {
        if (consumedIncomingIds.has(event.id)) {
          throw new AmeCallError("この着信は処理済みです", { code: "CALL_STATE" });
        }
        throw new AmeCallError("着信が見つからないか、失効しています", { code: "CALL_TIMEOUT" });
      }
      if (internal.consumed) {
        throw new AmeCallError("この着信は処理済みです", { code: "CALL_STATE" });
      }
      if (Date.now() > internal.expiresAt) {
        deleteIncoming(event.id);
        throw new AmeCallError("着信が見つからないか、失効しています", { code: "CALL_TIMEOUT" });
      }
      internal.consumed = true;
      deleteIncoming(event.id);
      try {
        const sessionProxy = startCallSession("direct", internal.callerMid, callOptions, internal);
        rememberConsumedIncoming(event.id);
        return sessionProxy;
      } catch (error) {
        internal.consumed = false;
        if (state !== "closed" && Date.now() <= internal.expiresAt) {
          incomingCalls.set(event.id, internal);
          armIncomingTimer(internal);
        }
        throw wrapError(error);
      }
    },

    async rejectCall(event) {
      if (!isRecord(event) || typeof event.id !== "string" || event.id.length === 0) {
        throw invalidArgument("着信イベントが必要です");
      }
      if (state === "closed") {
        throw new AmeCallError("クライアントは閉じています", { code: "CALL_STATE" });
      }
      const internal = incomingCalls.get(event.id);
      if (!internal) {
        if (consumedIncomingIds.has(event.id)) {
          throw new AmeCallError("この着信は処理済みです", { code: "CALL_STATE" });
        }
        return { notified: false };
      }
      if (Date.now() > internal.expiresAt) {
        deleteIncoming(event.id);
        emitter.emit("call:cancel", {
          id: internal.id,
          from: internal.callerMid,
          reason: "timeout",
        });
        return { notified: false };
      }
      deleteIncoming(event.id, true);
      try {
        const mod = await loadCallModule();
        if (typeof mod.rejectCall === "function") {
          const result = await mod.rejectCall(client[kInternal], internal);
          return { notified: isRecord(result) ? Boolean(result.notified) : false };
        }
      } catch (error) {
        logger?.warn?.("着信拒否の通知に失敗しました");
      }
      return { notified: false };
    },

    joinGroupCall(chatMid, callOptions) {
      return startCallSession("group", chatMid, callOptions, null);
    },
  };

  client[kInternal] = {
    transport,
    storage,
    logger,
    device,
    stability,
    codec: clientCodec,
    get profile() {
      return profile;
    },
    get session() {
      return session;
    },
    deviceId,
    acquireRoute,
    acquireGroupRoute,
    getIncoming: (id) => incomingCalls.get(id),
    consumeIncoming: (id) => deleteIncoming(id, true) ?? undefined,
    emit: (event, payload) => emitter.emit(event, payload),
  };

  return client;
}

export { createMemoryStorage };
