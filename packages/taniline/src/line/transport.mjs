// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import { decodeMessage, encodeMessage, zigzagEncode } from "../codec/thrift-compact.mjs";
import { AmeCallError, abortedError, isAbortError, mapTalkErrorCode } from "./errors.mjs";

export const DeviceProfiles = Object.freeze({
  android: { device: "ANDROID", appVersion: "26.6.2", systemName: "Android OS", systemVersion: "16" },
  "android-secondary": { device: "ANDROIDSECONDARY", appVersion: "26.6.2", systemName: "Android OS", systemVersion: "16" },
  "desktop-windows": { device: "DESKTOPWIN", appVersion: "9.7.0.3556", systemName: "WINDOWS", systemVersion: "10.0.0-NT-x64" },
  "desktop-mac": { device: "DESKTOPMAC", appVersion: "8.7.0", systemName: "MAC", systemVersion: "10.15.7" },
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function responseExcerpt(bytes) {
  if (!bytes || bytes.length === 0) return "";
  let text = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 1024));
  text = text.replace(/[^\x20-\x7e\u3000-\u30ff\u4e00-\u9fff\uff00-\uffef]+/g, " ");
  text = text.replace(/[A-Za-z0-9+/=_-]{40,}/g, "[redacted]");
  text = text.replace(/\s+/g, " ").trim();
  return text.slice(0, 240);
}

export class LineTransport {
  #fetch;
  #endpoint;
  #profile;
  #version;
  #logger;
  #timeoutMs;
  #seq = 0;
  #reqSeqs = new Map();
  #refreshFlight = null;

  accessToken = null;
  refreshHandler = null;
  onTokenRotated = null;

  constructor(options = {}) {
    this.#fetch = options.fetch ?? globalThis.fetch;
    if (typeof this.#fetch !== "function") {
      throw new AmeCallError("fetchが利用できません", { code: "UNSUPPORTED" });
    }
    this.#endpoint = (options.endpoint ?? "legy.line-apps.com").replace(/^https?:\/\//, "").replace(/\/$/, "");
    this.#profile = DeviceProfiles[options.device ?? "android-secondary"];
    if (!this.#profile) {
      throw new AmeCallError(`未知の端末種別です: ${options.device}`, { code: "INVALID_ARGUMENT" });
    }
    this.#version = options.version;
    this.#logger = options.logger;
    this.#timeoutMs = options.timeoutMs ?? 30_000;
  }

  get deviceProfile() {
    return this.#profile;
  }

  get endpoint() {
    return this.#endpoint;
  }

  get applicationHeader() {
    const version = this.#version ?? this.#profile.appVersion;
    return [this.#profile.device, version, this.#profile.systemName, this.#profile.systemVersion].join("\t");
  }

  get userAgent() {
    return `Line/${this.#version ?? this.#profile.appVersion}`;
  }

  nextReqSeq(name) {
    const next = (this.#reqSeqs.get(name) ?? 0) + 1;
    this.#reqSeqs.set(name, next);
    return next;
  }

  async #refreshOnce() {
    if (!this.refreshHandler) return false;
    if (!this.#refreshFlight) {
      this.#refreshFlight = (async () => {
        await this.refreshHandler();
        return true;
      })().finally(() => {
        this.#refreshFlight = null;
      });
    }
    return this.#refreshFlight;
  }

  async rpc(options) {
    const {
      path,
      method,
      argsSchema,
      args = {},
      resultSchema,
      timeoutMs,
      signal,
      auth = true,
      idempotent = false,
      longPollMs,
      headers: extraHeaders,
      allowRefresh = true,
      endpoint,
    } = options;
    let refreshed = false;
    let attempt = 0;
    for (;;) {
      try {
        return await this.#rpcOnce({
          path, method, argsSchema, args, resultSchema,
          timeoutMs, signal, auth, longPollMs, extraHeaders, endpoint,
        });
      } catch (error) {
        if (error instanceof AmeCallError && error.serverCode === 119 && allowRefresh && !refreshed) {
          refreshed = true;
          const ok = await this.#refreshOnce().catch(() => false);
          if (ok) continue;
          throw error;
        }
        const retryable = error instanceof AmeCallError && error.retryable;
        if (idempotent && retryable && attempt < 2 && !signal?.aborted) {
          attempt++;
          await sleep(300 * 2 ** (attempt - 1));
          continue;
        }
        throw error;
      }
    }
  }

  async #rpcOnce({ path, method, argsSchema, args, resultSchema, timeoutMs, signal, auth, longPollMs, extraHeaders, endpoint }) {
    if (signal?.aborted) throw abortedError();
    const seq = ++this.#seq;
    let body;
    try {
      body = encodeMessage({
        name: method,
        type: "call",
        seqId: Number(zigzagEncode(seq)),
        schema: argsSchema,
        value: args,
      });
    } catch (error) {
      throw new AmeCallError(`${method} の引数を符号化できませんでした`, {
        code: "INVALID_ARGUMENT", cause: error, method, path,
      });
    }
    const headers = {
      "x-line-application": this.applicationHeader,
      "user-agent": this.userAgent,
      "content-type": "application/x-thrift; protocol=TCOMPACT",
      "x-lal": "ja_JP",
      "x-lpv": "1",
      "x-lhm": "POST",
      accept: "application/x-thrift",
      ...extraHeaders,
    };
    if (auth && this.accessToken) headers["x-line-access"] = this.accessToken;
    if (longPollMs) headers["x-lst"] = String(longPollMs);

    const controller = new AbortController();
    const limit = timeoutMs ?? (longPollMs ? longPollMs + 15_000 : this.#timeoutMs);
    const timer = setTimeout(() => controller.abort(new Error("timeout")), limit);
    timer.unref?.();
    const onAbort = () => controller.abort(signal.reason);
    signal?.addEventListener("abort", onAbort, { once: true });
    let response;
    try {
      response = await this.#fetch(`https://${endpoint ?? this.#endpoint}${path}`, {
        method: "POST",
        headers,
        body,
        signal: controller.signal,
      });
    } catch (error) {
      if (signal?.aborted || isAbortError(error) && signal?.aborted) throw abortedError(error);
      if (controller.signal.aborted) {
        throw new AmeCallError(`${method} がタイムアウトしました`, {
          code: "NETWORK", retryable: true, cause: error, method, path,
        });
      }
      throw new AmeCallError(`${method} の通信に失敗しました`, {
        code: "NETWORK", retryable: true, cause: error, method, path,
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }

    let nextAccess = null;
    try {
      nextAccess = response.headers?.get?.("x-line-next-access");
    } catch {}
    if (nextAccess && nextAccess !== this.accessToken) {
      this.accessToken = nextAccess;
      try {
        this.onTokenRotated?.(nextAccess);
      } catch {

      }
    }

    let lc = null;
    try {
      lc = response.headers?.get?.("x-lc");
    } catch {}
    const status = lc ? Number(lc) : response.status;
    let bytes;
    try {
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      if (signal?.aborted) throw abortedError(error);
      throw new AmeCallError(`${method} の応答を読み取れませんでした`, {
        code: "NETWORK", retryable: true, cause: error, method, path,
      });
    }
    if (status === 204 || bytes.length === 0) {
      if (status >= 200 && status < 300) return null;
    }
    if (status < 200 || status >= 300) {
      const excerpt = responseExcerpt(bytes);
      let serverCode;
      let serverReason;
      if (resultSchema && bytes.length > 0) {
        try {
          const decodedError = decodeMessage(bytes, resultSchema);
          const exception = decodedError.value?.e ?? decodedError.value?.te
            ?? decodedError.value?.be ?? decodedError.value?.ce ?? decodedError.value?.ere;
          if (exception) {
            serverCode = exception.code ?? exception.errorCode;
            serverReason = exception.reason;
          }
        } catch {}
      }
      const detail = [
        serverCode !== undefined ? `code=${serverCode}` : "",
        serverReason ? `reason=${String(serverReason).slice(0, 120)}` : "",
        excerpt ? `body=${excerpt}` : "",
      ].filter(Boolean).join(" ");
      throw new AmeCallError(
        `${method} がHTTP ${status}で失敗しました${detail ? ` (${detail})` : ""}`,
        {
          code: status === 401 || status === 403 ? "AUTH" : "NETWORK",
          retryable: status >= 500,
          method,
          path,
          httpStatus: status,
          responseExcerpt: excerpt || undefined,
          serverCode,
          serverReason,
        },
      );
    }
    if (!resultSchema) return bytes;
    let decoded;
    try {
      decoded = decodeMessage(bytes, resultSchema);
    } catch (error) {
      throw new AmeCallError(`${method} の応答を解釈できませんでした`, {
        code: "PROTOCOL", cause: error, method, path,
      });
    }
    const value = decoded.value ?? {};
    if (value.success !== undefined) return value.success;
    const exception = value.e ?? value.te ?? value.be ?? value.ce ?? value.ere
      ?? value.accessTokenRefreshException;
    if (exception) {
      const serverCode = exception.code ?? exception.errorCode;
      const mapped = mapTalkErrorCode(serverCode);
      throw new AmeCallError(
        `${method} がサーバー例外で失敗しました (code=${serverCode})`,
        {
          code: mapped.code,
          retryable: mapped.retryable,
          serverCode,
          serverReason: exception.reason,
          method,
          path,
        },
      );
    }
    return undefined;
  }

  async requestRaw(options) {
    const { path, method = "GET", headers: extraHeaders, timeoutMs, signal, auth = true, endpoint } = options ?? {};
    if (!path || typeof path !== "string") {
      throw new AmeCallError("pathが必要です", { code: "INVALID_ARGUMENT" });
    }
    if (signal?.aborted) throw abortedError();
    const headers = {
      "x-line-application": this.applicationHeader,
      "user-agent": this.userAgent,
      "x-lal": "ja_JP",
      ...extraHeaders,
    };
    if (auth && this.accessToken) headers["x-line-access"] = this.accessToken;
    const controller = new AbortController();
    const limit = timeoutMs ?? this.#timeoutMs;
    const timer = setTimeout(() => controller.abort(new Error("timeout")), limit);
    timer.unref?.();
    const onAbort = () => controller.abort(signal.reason);
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const response = await this.#fetch(`https://${endpoint ?? this.#endpoint}${path}`, {
        method,
        headers,
        signal: controller.signal,
      });
      const bytes = new Uint8Array(await response.arrayBuffer());
      return { status: response.status, headers: response.headers, bytes };
    } catch (error) {
      if (signal?.aborted) throw abortedError(error);
      if (controller.signal.aborted) {
        throw new AmeCallError(`${path} がタイムアウトしました`, {
          code: "NETWORK", retryable: true, cause: error, path,
        });
      }
      if (error instanceof AmeCallError) throw error;
      throw new AmeCallError(`${path} の通信に失敗しました`, {
        code: "NETWORK", retryable: true, cause: error, path,
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }
}
