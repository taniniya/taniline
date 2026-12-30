// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import {
  constants,
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  publicEncrypt,
  randomBytes,
  randomInt,
} from "node:crypto";
import { base64ToBytes, bytesToBase64, bytesToHex, concatBytes, hexToBytes, utf8Encode } from "../codec/bytes.mjs";
import { decodeMessage } from "../codec/thrift-compact.mjs";
import { AmeCallError, abortedError, invalidArgument, unsupportedError, wrapError } from "./errors.mjs";
import {
  ConfirmE2eeLoginArgs,
  ConfirmE2eeLoginResult,
  GetRsaKeyInfoArgs,
  GetRsaKeyInfoResult,
  Lf1ResultSchema,
  LoginArgs,
  LoginResultMessageSchema,
  QrCreateCodeResult,
  QrCreatePinResult,
  QrCreateSessionArgs,
  QrCreateSessionResult,
  QrEmptyResult,
  QrLoginResultSchema,
  QrLoginV2ForSecureArgs,
  QrSessionArgs,
  QrVerifyCertificateArgs,
  RefreshArgs,
  RefreshResult,
} from "./schemas.mjs";
import { StorageKeys } from "./storage.mjs";

const QR_PATH = "/acct/lgn/sq/v1";
const JP_ENDPOINT = "legy-jp.line-apps.com";
const DESKTOP_HEADERS = {
  "x-line-application": "DESKTOPMAC\t8.7.0\tMAC\t10.15.7",
  "user-agent": "Line/8.7.0",
};
const QR_LONG_POLL_PATH = "/acct/lp/lgn/sq/v1";
const REFRESH_PATH = "/EXT/auth/tokenrefresh/v1";
const LF1_PATH = "/LF1";
const X25519_P = (1n << 255n) - 19n;

function warn(logger, message) {
  try {
    logger?.warn?.(message);
  } catch {}
}

function loginEndpoints(transport) {
  const endpoint = transport.endpoint ?? "legy.line-apps.com";
  if (endpoint === "legy.line-apps.com" || endpoint === JP_ENDPOINT) {
    return ["legy.line-apps.com", JP_ENDPOINT];
  }
  return [endpoint];
}

function sleepAbortable(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortedError());
    };
    if (signal?.aborted) {
      clearTimeout(timer);
      reject(abortedError());
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function isHardHttpError(error) {
  return error?.httpStatus === 400 || error?.httpStatus === 404 || error?.httpStatus === 405;
}

function checkAborted(signal) {
  if (signal?.aborted) throw abortedError();
}

function stageError(stage, error, code = "UNKNOWN") {
  if (error instanceof AmeCallError) {
    if (error.code === "ABORTED") return error;
    return new AmeCallError(`${stage}: ${error.message}`, {
      code: error.code,
      retryable: error.retryable,
      serverCode: error.serverCode,
      serverReason: error.serverReason,
      method: error.method,
      path: error.path,
      httpStatus: error.httpStatus,
      responseExcerpt: error.responseExcerpt,
      cause: error,
    });
  }
  return new AmeCallError(`${stage}: ${error?.message ?? String(error)}`, { code, cause: error });
}

async function callStage(stage, fn, code) {
  try {
    return await fn();
  } catch (error) {
    throw stageError(stage, error, code);
  }
}

function sha256(...parts) {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part);
  return new Uint8Array(hash.digest());
}

function xorFold16(bytes) {
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = bytes[i] ^ bytes[i + 16];
  return out;
}

function clampPrivateKey(raw) {
  const key = new Uint8Array(raw);
  key[0] &= 248;
  key[31] = (key[31] & 127) | 64;
  return key;
}

function x25519Pure(privateRaw, publicRaw) {
  const decode = (bytes) => {
    let value = 0n;
    for (let i = 31; i >= 0; i--) value = (value << 8n) | BigInt(bytes[i]);
    return value;
  };
  const scalarBytes = clampPrivateKey(privateRaw);
  const scalar = decode(scalarBytes);
  let x1 = decode(publicRaw) & ((1n << 255n) - 1n);
  let x2 = 1n;
  let z2 = 0n;
  let x3 = x1;
  let z3 = 1n;
  let swap = 0n;
  const mod = (value) => ((value % X25519_P) + X25519_P) % X25519_P;
  const pow = (base, exponent) => {
    let result = 1n;
    let current = mod(base);
    let exp = exponent;
    while (exp > 0n) {
      if (exp & 1n) result = (result * current) % X25519_P;
      current = (current * current) % X25519_P;
      exp >>= 1n;
    }
    return result;
  };
  for (let t = 254; t >= 0; t--) {
    const bit = (scalar >> BigInt(t)) & 1n;
    swap ^= bit;
    if (swap === 1n) {
      [x2, x3] = [x3, x2];
      [z2, z3] = [z3, z2];
    }
    swap = bit;
    const a = mod(x2 + z2);
    const aa = (a * a) % X25519_P;
    const b = mod(x2 - z2);
    const bb = (b * b) % X25519_P;
    const e = mod(aa - bb);
    const c = mod(x3 + z3);
    const d = mod(x3 - z3);
    const da = (d * a) % X25519_P;
    const cb = (c * b) % X25519_P;
    x3 = (mod(da + cb) ** 2n) % X25519_P;
    z3 = (x1 * (mod(da - cb) ** 2n)) % X25519_P;
    x2 = (aa * bb) % X25519_P;
    z2 = (e * mod(aa + 121665n * e)) % X25519_P;
  }
  if (swap === 1n) {
    [x2, x3] = [x3, x2];
    [z2, z3] = [z3, z2];
  }
  const result = (x2 * pow(z2, X25519_P - 2n)) % X25519_P;
  const out = new Uint8Array(32);
  let value = result;
  for (let i = 0; i < 32; i++) {
    out[i] = Number(value & 255n);
    value >>= 8n;
  }
  return out;
}

function rawKeyFromKeyObject(keyObject, kind) {
  try {
    const jwk = keyObject.export({ format: "jwk" });
    const encoded = kind === "public" ? jwk.x : jwk.d;
    if (typeof encoded === "string" && encoded.length > 0) {
      const raw = new Uint8Array(Buffer.from(encoded, "base64url"));
      if (raw.length === 32) return raw;
    }
  } catch {}
  const der = kind === "public"
    ? keyObject.export({ format: "der", type: "spki" })
    : keyObject.export({ format: "der", type: "pkcs8" });
  const raw = new Uint8Array(der.subarray(der.length - 32));
  if (raw.length !== 32) throw new Error("鍵の取り出しに失敗しました");
  return raw;
}

function generateLoginKeyPair() {
  try {
    const { publicKey, privateKey } = generateKeyPairSync("x25519");
    return {
      publicRaw: rawKeyFromKeyObject(publicKey, "public"),
      privateRaw: rawKeyFromKeyObject(privateKey, "private"),
    };
  } catch {}
  const privateRaw = clampPrivateKey(new Uint8Array(randomBytes(32)));
  const basePoint = new Uint8Array(32);
  basePoint[0] = 9;
  return { publicRaw: x25519Pure(privateRaw, basePoint), privateRaw };
}

function sharedSecret(privateRaw, publicRaw) {
  if (!(publicRaw instanceof Uint8Array) || publicRaw.length !== 32) {
    throw new AmeCallError("相手の公開鍵が32バイトではありません", { code: "E2EE" });
  }
  try {
    const privateKey = createPrivateKeyFromRaw(privateRaw);
    const publicKey = createPublicKeyFromRaw(publicRaw);
    const secret = new Uint8Array(diffieHellman({ privateKey, publicKey }));
    if (secret.length === 32 && secret.some((byte) => byte !== 0)) return secret;
  } catch {}
  const secret = x25519Pure(privateRaw, publicRaw);
  if (secret.every((byte) => byte === 0)) {
    throw new AmeCallError("共有秘密の生成に失敗しました", { code: "E2EE" });
  }
  return secret;
}

function createPrivateKeyFromRaw(raw) {
  const prefix = hexToBytes("302e020100300506032b656e04220420");
  return createPrivateKey({
    key: Buffer.from(concatBytes(prefix, raw)),
    format: "der",
    type: "pkcs8",
  });
}

function createPublicKeyFromRaw(raw) {
  const prefix = hexToBytes("302a300506032b656e032100");
  return createPublicKey({
    key: Buffer.from(concatBytes(prefix, raw)),
    format: "der",
    type: "spki",
  });
}


function sessionFromTokenV3(tokenV3, fallbackToken) {
  if (tokenV3?.accessToken) {
    const issued = Number(tokenV3.tokenIssueTimeEpochSec ?? 0);
    const duration = Number(tokenV3.durationUntilRefreshInSec ?? 0);
    return {
      accessToken: tokenV3.accessToken,
      refreshToken: tokenV3.refreshToken,
      expire: issued && duration ? (issued + duration) * 1000 : undefined,
      loginSessionId: tokenV3.loginSessionId,
    };
  }
  return { accessToken: fallbackToken };
}

export async function refreshAccessToken(transport, refreshToken, signal) {
  const result = await callStage("トークン更新", () => transport.rpc({
    path: REFRESH_PATH,
    method: "refresh",
    argsSchema: RefreshArgs,
    args: { request: { refreshToken } },
    resultSchema: RefreshResult,
    signal,
    allowRefresh: false,
  }));
  if (!result?.accessToken) {
    throw new AmeCallError("トークン更新の応答にaccessTokenがありません", { code: "AUTH" });
  }
  const issued = Number(result.tokenIssueTimeEpochSec ?? 0);
  const duration = Number(result.durationUntilRefreshInSec ?? 0);
  return {
    accessToken: result.accessToken,
    refreshToken: result.refreshToken ?? refreshToken,
    expire: issued && duration ? (issued + duration) * 1000 : undefined,
  };
}

export async function qrLogin(transport, storage, options) {
  const { onQr, onPin, signal, logger, persistQrPrivateKey = false } = options ?? {};
  if (typeof onQr !== "function") throw invalidArgument("onQrが必要です");
  const keyPair = await callStage("QRログイン鍵生成", async () => generateLoginKeyPair(), "E2EE");
  if (persistQrPrivateKey) {
    await callStage("QRログイン鍵保存", () => storage.set(
      StorageKeys.sqrPrivateKey,
      bytesToBase64(keyPair.privateRaw),
    ));
  }
  const secret = encodeURIComponent(bytesToBase64(keyPair.publicRaw));
  const endpoint = loginEndpoints(transport)[0];
  let lastWaitError = null;

  for (let qrAttempt = 0; qrAttempt < 5; qrAttempt++) {
    checkAborted(signal);
    const session = await callStage("QRセッション作成", () => transport.rpc({
      path: QR_PATH, method: "createSession", endpoint,
      argsSchema: QrCreateSessionArgs, args: { request: {} },
      resultSchema: QrCreateSessionResult, auth: false, signal,
    }));
    const authSessionId = session?.authSessionId;
    if (!authSessionId || typeof authSessionId !== "string") {
      throw new AmeCallError("createSessionの応答にauthSessionIdがありません", { code: "PROTOCOL" });
    }
    const code = await callStage("QRコード発行", () => transport.rpc({
      path: QR_PATH, method: "createQrCodeForSecure", endpoint,
      argsSchema: QrSessionArgs, args: { request: { authSessionId } },
      resultSchema: QrCreateCodeResult, auth: false, signal,
    }));
    if (!code?.callbackUrl || typeof code.callbackUrl !== "string") {
      throw new AmeCallError("createQrCodeForSecureの応答にcallbackUrlがありません", { code: "PROTOCOL" });
    }
    const separator = code.callbackUrl.includes("?") ? "&" : "?";
    await callStage("QR表示", () => onQr(`${code.callbackUrl}${separator}secret=${secret}&e2eeVersion=1`));
    const maxCount = Number.isInteger(code.longPollingMaxCount) && code.longPollingMaxCount > 0
      ? code.longPollingMaxCount
      : 30;
    const intervalSec = Number.isFinite(code.longPollingIntervalSec) && code.longPollingIntervalSec > 0
      ? code.longPollingIntervalSec
      : 5;
    const waitMs = options.qrWaitMs
      ?? Math.min(Math.max(maxCount * intervalSec * 1000, 120_000), 600_000);
    const intervalMs = options.qrPollIntervalMs
      ?? Math.min(Math.max(intervalSec * 1000, 1000), 10_000);
    const pollHeaders = { "x-line-access": authSessionId };
    const pace = async (startedAt, deadline) => {
      const elapsed = Date.now() - startedAt;
      const remaining = deadline - Date.now();
      if (remaining > 0) {
        await sleepAbortable(Math.min(Math.max(intervalMs - elapsed, 0), remaining), signal);
      }
    };

    let pin = null;
    let verified = false;
    let hardErrors = 0;
    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline && !verified) {
      checkAborted(signal);
      const startedAt = Date.now();
      const remaining = deadline - startedAt;
      try {
        await transport.rpc({
          path: QR_LONG_POLL_PATH, method: "checkQrCodeVerified", endpoint,
          argsSchema: QrSessionArgs, args: { request: { authSessionId } },
          resultSchema: QrEmptyResult, auth: false, signal,
          longPollMs: Math.min(Math.max(remaining, 1000), 150_000),
          headers: pollHeaders,
        });
      } catch (error) {
        if (error.code === "ABORTED") throw error;
        lastWaitError = error;
        hardErrors = isHardHttpError(error) ? hardErrors + 1 : 0;
        if (hardErrors >= 5) break;
        await pace(startedAt, deadline);
        continue;
      }
      hardErrors = 0;
      const cert = await callStage("QR証明書読み込み", () => storage.get(StorageKeys.qrCert));
      try {
        await transport.rpc({
          path: QR_PATH, method: "verifyCertificate", endpoint,
          argsSchema: QrVerifyCertificateArgs,
          args: { request: { authSessionId, certificate: cert ?? undefined } },
          resultSchema: QrEmptyResult, auth: false, signal,
        });
        verified = true;
        break;
      } catch (error) {
        if (error.code === "ABORTED") throw error;
        lastWaitError = error;
        warn(logger, "QR証明書確認を通過しませんでした。PIN確認へ進みます");
      }
      try {
        const pinResult = await transport.rpc({
          path: QR_PATH, method: "createPinCode", endpoint,
          argsSchema: QrSessionArgs, args: { request: { authSessionId } },
          resultSchema: QrCreatePinResult, auth: false, signal,
        });
        pin = pinResult?.pinCode;
        if (!pin) throw new AmeCallError("createPinCodeの応答にpinCodeがありません", { code: "PROTOCOL" });
        verified = true;
      } catch (error) {
        if (error.code === "ABORTED") throw error;
        lastWaitError = error;
        if (error.serverCode !== 100 && !isHardHttpError(error)) {
          warn(logger, "QR PIN発行を待機中です。再試行します");
        }
        hardErrors = isHardHttpError(error) ? hardErrors + 1 : 0;
        if (hardErrors >= 5) break;
      }
      if (!verified) await pace(startedAt, deadline);
    }
    if (!verified) {
      warn(logger, "QRコードを再発行します");
      continue;
    }

    if (pin) {
      await callStage("QR PIN表示", () => onPin?.(pin));
      let pinVerified = false;
      let pinHardErrors = 0;
      const pinDeadline = Date.now() + (options.qrPinWaitMs ?? waitMs);
      while (Date.now() < pinDeadline && !pinVerified) {
        checkAborted(signal);
        const startedAt = Date.now();
        const remaining = pinDeadline - startedAt;
        try {
          await transport.rpc({
            path: QR_LONG_POLL_PATH, method: "checkPinCodeVerified", endpoint,
            argsSchema: QrSessionArgs, args: { request: { authSessionId } },
            resultSchema: QrEmptyResult, auth: false, signal,
            longPollMs: Math.min(Math.max(remaining, 1000), 150_000),
            headers: pollHeaders,
          });
          pinVerified = true;
        } catch (error) {
          if (error.code === "ABORTED") throw error;
          lastWaitError = error;
          pinHardErrors = isHardHttpError(error) ? pinHardErrors + 1 : 0;
          if (pinHardErrors >= 5) break;
          await pace(startedAt, pinDeadline);
        }
      }
      if (!pinVerified) {
        warn(logger, "PIN確認が完了しなかったため、QRコードを再発行します");
        continue;
      }
    }

    const profile = transport.deviceProfile;
    const nonceValue = code.nonce instanceof Uint8Array && code.nonce.length > 0
      ? new TextDecoder().decode(code.nonce)
      : (typeof code.nonce === "string" ? code.nonce : "");
    const loginRequest = {
      authSessionId,
      systemName: profile.systemName,
      modelName: "AmeCall",
      autoLoginIsRequired: true,
      nonce: nonceValue || pin || "",
    };
    let result;
    try {
      result = await transport.rpc({
        path: QR_PATH, method: "qrCodeLoginV2ForSecure", endpoint,
        argsSchema: QrLoginV2ForSecureArgs, args: { request: loginRequest },
        resultSchema: QrLoginResultSchema, auth: false, signal,
      });
    } catch (error) {
      const alternate = pin && nonceValue && pin !== nonceValue ? pin : null;
      if (!alternate || error.code === "ABORTED" || error.code === "NETWORK") {
        throw stageError("QRログイン確定", error);
      }
      warn(logger, "nonce形式でQRログインに失敗したため、PIN形式で再試行します");
      result = await callStage("QRログイン確定", () => transport.rpc({
        path: QR_PATH, method: "qrCodeLoginV2ForSecure", endpoint,
        argsSchema: QrLoginV2ForSecureArgs,
        args: { request: { ...loginRequest, nonce: alternate } },
        resultSchema: QrLoginResultSchema, auth: false, signal,
      }));
    }
    if (result?.certificate) {
      await callStage("QR証明書保存", () => storage.set(StorageKeys.qrCert, result.certificate));
    }
    const sessionInfo = sessionFromTokenV3(result?.tokenV3IssueResult, result?.accessTokenV2);
    if (!sessionInfo.accessToken) {
      throw new AmeCallError("QRログイン応答にトークンがありません", { code: "PROTOCOL" });
    }
    return { ...sessionInfo, mid: result?.mid };
  }
  const detail = lastWaitError ? ` (最後の待機エラー: ${lastWaitError.message})` : "";
  throw new AmeCallError(`QRコードの有効期限が切れました${detail}`, {
    code: "AUTH",
    retryable: true,
    httpStatus: lastWaitError?.httpStatus,
    responseExcerpt: lastWaitError?.responseExcerpt,
    serverCode: lastWaitError?.serverCode,
    cause: lastWaitError ?? undefined,
  });
}

function rsaEncryptCredential(rsaKey, email, password) {
  let n;
  let e;
  try {
    n = hexToBytes(rsaKey.nvalue);
    e = hexToBytes(rsaKey.evalue);
  } catch (error) {
    throw new AmeCallError("RSA鍵情報の形式が不正です", { code: "PROTOCOL", cause: error });
  }
  const toB64Url = (bytes) => Buffer.from(bytes).toString("base64url");
  let publicKey;
  try {
    publicKey = createPublicKey({
      key: { kty: "RSA", n: toB64Url(n), e: toB64Url(e) },
      format: "jwk",
    });
  } catch (error) {
    throw new AmeCallError("RSA公開鍵を構築できませんでした", { code: "PROTOCOL", cause: error });
  }
  const parts = [rsaKey.sessionKey, email, password].map((value) => Buffer.from(value, "utf8"));
  for (const part of parts) {
    if (part.length > 255) {
      throw invalidArgument("メールアドレスまたはパスワードが長すぎます");
    }
  }
  const plain = Buffer.concat(parts.flatMap((part) => [Buffer.from([part.length]), part]));
  try {
    const encrypted = publicEncrypt(
      { key: publicKey, padding: constants.RSA_PKCS1_PADDING },
      plain,
    );
    return bytesToHex(new Uint8Array(encrypted));
  } catch (error) {
    throw new AmeCallError("認証情報のRSA暗号化に失敗しました", { code: "AUTH", cause: error });
  }
}

function encryptLoginSecret(publicRaw, pin) {
  const pinBytes = utf8Encode(pin);
  const key = xorFold16(sha256(pinBytes));
  const iv = xorFold16(sha256(pinBytes, utf8Encode("IV")));
  const cipher = createCipheriv("aes-128-cbc", key, iv);
  return new Uint8Array(Buffer.concat([cipher.update(publicRaw), cipher.final()]));
}

function decryptKeyChain(privateRaw, primaryPublicRaw, encrypted) {
  const shared = sharedSecret(privateRaw, primaryPublicRaw);
  const attempts = [];
  if (encrypted.length > 24) {
    attempts.push(() => {
      const salt = encrypted.subarray(0, 8);
      const mac = encrypted.subarray(encrypted.length - 16);
      const ciphertext = encrypted.subarray(8, encrypted.length - 16);
      const key = sha256(shared, salt, utf8Encode("Key"));
      const iv = xorFold16(sha256(shared, salt, utf8Encode("IV")));
      const macCipher = createCipheriv("aes-256-ecb", key, null);
      macCipher.setAutoPadding(false);
      const expected = new Uint8Array(Buffer.concat([
        macCipher.update(xorFold16(sha256(ciphertext))),
        macCipher.final(),
      ]));
      if (!expected.every((byte, index) => byte === mac[index])) {
        throw new Error("鍵チェーンのMACが一致しません");
      }
      const decipher = createDecipheriv("aes-256-cbc", key, iv);
      return new Uint8Array(Buffer.concat([decipher.update(ciphertext), decipher.final()]));
    });
  }
  attempts.push(() => {
    const key = xorFold16(sha256(shared));
    const iv = xorFold16(sha256(shared, primaryPublicRaw, utf8Encode("IV")));
    const decipher = createDecipheriv("aes-128-cbc", key, iv);
    return new Uint8Array(Buffer.concat([decipher.update(encrypted), decipher.final()]));
  });
  attempts.push(() => {
    const key = sha256(shared, utf8Encode("Key"));
    const iv = xorFold16(sha256(shared, primaryPublicRaw, utf8Encode("IV")));
    const decipher = createDecipheriv("aes-256-cbc", key, iv);
    return new Uint8Array(Buffer.concat([decipher.update(encrypted), decipher.final()]));
  });
  let lastError = null;
  for (const attempt of attempts) {
    try {
      const plain = attempt();
      if (plain.length > 0) return plain;
    } catch (error) {
      lastError = error;
    }
  }
  throw new AmeCallError("鍵チェーンの復号に失敗しました", { code: "E2EE", cause: lastError });
}

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (typeof value === "string" && value.length > 0) {
    try {
      return base64ToBytes(value);
    } catch {
      return null;
    }
  }
  return null;
}

function extractLoginMetadata(value, depth = 0) {
  if (!value || typeof value !== "object" || depth > 6) return null;
  const encryptedKeyChain = toBytes(value.encryptedKeyChain);
  const publicKey = toBytes(value.publicKey);
  if (encryptedKeyChain && publicKey) {
    return { encryptedKeyChain, publicKey, keyId: value.keyId, verifier: value.verifier };
  }
  if (typeof value.verifier === "string" && value.verifier.length > 0 && depth > 0) {
    return { verifier: value.verifier };
  }
  if (typeof value.metadata === "string" && value.metadata.length > 0) {
    try {
      return extractLoginMetadata(JSON.parse(value.metadata), depth + 1);
    } catch {}
  }
  for (const key of ["metadata", "metaData", "result", "success", "data"]) {
    if (value[key] && typeof value[key] === "object") {
      const found = extractLoginMetadata(value[key], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function parseLf1Response(bytes) {
  if (!bytes || bytes.length === 0) return null;
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes).trim();
  if (text.startsWith("{") || text.startsWith("[")) {
    try {
      return extractLoginMetadata(JSON.parse(text));
    } catch {}
  }
  try {
    const decoded = decodeMessage(bytes, Lf1ResultSchema);
    return extractLoginMetadata(decoded.value ?? {});
  } catch {
    return null;
  }
}

async function pollLf1(transport, verifier, options) {
  const { signal, logger } = options;
  const deadline = Date.now() + (options.pinTimeoutMs ?? 300_000);
  let attempt = 0;
  for (;;) {
    checkAborted(signal);
    if (Date.now() >= deadline) {
      throw new AmeCallError("認証コード確認が時間内に完了しませんでした", {
        code: "AUTH",
        retryable: true,
      });
    }
    attempt++;
    try {
      const response = await transport.requestRaw({
        path: LF1_PATH,
        endpoint: options.endpoint,
        method: "GET",
        headers: {
          "x-line-session-id": verifier,
          "x-lst": "110000",
        },
        timeoutMs: 125_000,
        signal,
        auth: false,
      });
      if (response.status === 204 || response.status === 410 || response.status === 408) continue;
      if (response.status < 200 || response.status >= 300) {
        const excerpt = response.bytes?.length
          ? new TextDecoder("utf-8", { fatal: false }).decode(response.bytes.subarray(0, 512))
            .replace(/[^\x20-\x7e]+/g, " ").replace(/[A-Za-z0-9+/=_-]{40,}/g, "[redacted]")
            .replace(/\s+/g, " ").trim().slice(0, 240)
          : "";
        throw new AmeCallError(
          `LF1がHTTP ${response.status}で失敗しました${excerpt ? ` (body=${excerpt})` : ""}`,
          {
            code: response.status === 401 || response.status === 403 ? "AUTH" : "NETWORK",
            retryable: response.status >= 500,
            path: LF1_PATH,
            httpStatus: response.status,
            responseExcerpt: excerpt || undefined,
          },
        );
      }
      const metadata = parseLf1Response(response.bytes);
      if (metadata) return metadata;
      warn(logger, "LF1応答に鍵チェーンが含まれていません。再試行します");
    } catch (error) {
      if (error.code === "ABORTED") throw error;
      if (error.code === "AUTH" && !error.retryable) throw stageError("認証コード確認待ち", error);
      warn(logger, "LF1確認待ちで失敗しました。再試行します");
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * attempt, 5000)));
  }
}

async function fetchRsaKey(transport, signal, logger) {
  const endpoints = loginEndpoints(transport);
  const routes = [];
  for (const endpoint of endpoints) {
    routes.push({ endpoint, path: "/api/v3/TalkService.do", headers: undefined });
    routes.push({ endpoint, path: "/api/v3/TalkService.do", headers: DESKTOP_HEADERS });
  }
  for (const endpoint of endpoints) {
    routes.push({ endpoint, path: "/AS4", headers: undefined });
    routes.push({ endpoint, path: "/api/v4/TalkService.do", headers: DESKTOP_HEADERS });
  }
  const failures = [];
  let lastError = null;
  for (const route of routes) {
    checkAborted(signal);
    try {
      const rsaKey = await transport.rpc({
        path: route.path, method: "getRSAKeyInfo", endpoint: route.endpoint,
        headers: route.headers,
        argsSchema: GetRsaKeyInfoArgs, args: { provider: 1 },
        resultSchema: GetRsaKeyInfoResult, auth: false, signal,
      });
      if (!rsaKey?.keynm || !rsaKey?.nvalue || !rsaKey?.evalue || !rsaKey?.sessionKey) {
        throw new AmeCallError("RSA鍵情報が不足しています", { code: "PROTOCOL" });
      }
      return { rsaKey, endpoint: route.endpoint, headers: route.headers };
    } catch (error) {
      if (error.code === "ABORTED") throw error;
      lastError = error;
      failures.push(`${route.endpoint}${route.path}: ${error.message}`);
      warn(logger, `RSA鍵取得経路を変更して再試行します (${route.endpoint}${route.path})`);
    }
  }
  throw new AmeCallError(`RSA鍵取得: 全経路で失敗しました (${failures.join(" / ")})`, {
    code: lastError?.code ?? "NETWORK",
    retryable: true,
    httpStatus: lastError?.httpStatus,
    responseExcerpt: lastError?.responseExcerpt,
    serverCode: lastError?.serverCode,
    cause: lastError ?? undefined,
  });
}

export async function passwordLogin(transport, storage, options) {
  const { email, password, onPin, signal, logger } = options ?? {};
  if (!email || typeof email !== "string" || !password || typeof password !== "string") {
    throw invalidArgument("emailとpasswordが必要です");
  }
  let pin = options.pincode;
  if (pin !== undefined && pin !== null && !/^\d{6}$/.test(String(pin))) {
    throw invalidArgument("認証コードは6桁の数字で指定してください");
  }
  pin = pin ? String(pin) : String(randomInt(0, 1_000_000)).padStart(6, "0");
  checkAborted(signal);
  const profile = transport.deviceProfile;
  const loginPath = profile.device.startsWith("ANDROID") ? "/api/v4p/rs" : "/api/v3p/rs";
  const certificate = await callStage("証明書読み込み", () => storage.get(StorageKeys.certForEmail(email)));
  const keyPair = await callStage("ログイン鍵生成", async () => generateLoginKeyPair(), "E2EE");

  let loginRoute = null;
  const attemptLogin = async (type, extra) => {
    const { rsaKey, endpoint, headers } = await fetchRsaKey(transport, signal, logger);
    const alternatePath = loginPath === "/api/v4p/rs" ? "/api/v3p/rs" : "/api/v4p/rs";
    const routes = [
      { endpoint, path: loginPath, headers },
      { endpoint, path: alternatePath, headers },
      ...loginEndpoints(transport)
        .filter((candidate) => candidate !== endpoint)
        .map((candidate) => ({ endpoint: candidate, path: loginPath, headers })),
    ];
    const failures = [];
    let lastError = null;
    for (const route of routes) {
      checkAborted(signal);
      try {
        const result = await transport.rpc({
          path: route.path, method: "loginV2", endpoint: route.endpoint,
          headers: route.headers,
          argsSchema: LoginArgs,
          args: {
            request: {
              type,
              identityProvider: 1,
              identifier: rsaKey.keynm,
              password: rsaEncryptCredential(rsaKey, email, password),
              keepLoggedIn: true,
              systemName: profile.systemName,
              certificate: certificate ?? undefined,
              modelName: "AmeCall",
              ...extra,
            },
          },
          resultSchema: LoginResultMessageSchema, auth: false, signal,
        });
        loginRoute = route;
        return result;
      } catch (error) {
        if (error.code === "ABORTED") throw error;
        lastError = error;
        failures.push(`${route.endpoint}${route.path}: ${error.message}`);
        if (!isHardHttpError(error)) break;
        warn(logger, `ログイン経路を変更して再試行します (${route.endpoint}${route.path})`);
      }
    }
    throw stageError(
      "パスワードログイン",
      failures.length > 1
        ? new AmeCallError(failures.join(" / "), {
          code: lastError?.code ?? "NETWORK",
          httpStatus: lastError?.httpStatus,
          responseExcerpt: lastError?.responseExcerpt,
          serverCode: lastError?.serverCode,
          cause: lastError ?? undefined,
        })
        : lastError,
    );
  };

  let result;
  let e2eeFlow = true;
  try {
    result = await attemptLogin(2, {
      secret: encryptLoginSecret(keyPair.publicRaw, pin),
      e2eeVersion: 1,
    });
  } catch (error) {
    if (error.serverCode !== 89) throw error;
    warn(logger, "E2EEログインが拒否されたため、通常ログインへ切り替えます");
    e2eeFlow = false;
    result = await attemptLogin(0, {});
  }
  if (!result || typeof result !== "object") {
    throw new AmeCallError("ログイン応答が空です", { code: "PROTOCOL" });
  }
  if (result.certificate) {
    await callStage("証明書保存", () => storage.set(StorageKeys.certForEmail(email), result.certificate));
  }
  if (result.type === 1 || result.authToken || result.tokenV3IssueResult) {
    const sessionInfo = sessionFromTokenV3(result.tokenV3IssueResult, result.authToken);
    if (!sessionInfo.accessToken) {
      throw new AmeCallError("ログイン応答にトークンがありません", { code: "PROTOCOL" });
    }
    return { ...sessionInfo, mid: result.mid };
  }
  if (result.type === 2) {
    throw new AmeCallError("QRコードでのログインが要求されました", { code: "AUTH" });
  }
  if (result.type === 4) {
    throw unsupportedError("SMS確認が必要なログインには未対応です");
  }
  if (result.type !== 3) {
    throw new AmeCallError(`ログインが完了しませんでした (type=${result.type})`, { code: "AUTH" });
  }
  const verifier = result.verifier;
  if (!verifier || typeof verifier !== "string") {
    throw new AmeCallError("端末確認応答にverifierがありません", { code: "PROTOCOL" });
  }
  await callStage("認証コード表示", () => onPin?.(e2eeFlow ? pin : (result.pinCode ?? pin)));
  await callStage("ログイン鍵保存", () => storage.set(
    StorageKeys.e2eeLoginPrivateKey,
    bytesToBase64(keyPair.privateRaw),
  ));

  const metadata = await pollLf1(transport, verifier, { ...options, endpoint: loginRoute?.endpoint });
  let nextVerifier = metadata.verifier;
  if (metadata.encryptedKeyChain && metadata.publicKey) {
    const keyChain = await callStage("鍵チェーン復号", async () => decryptKeyChain(
      keyPair.privateRaw,
      metadata.publicKey,
      metadata.encryptedKeyChain,
    ), "E2EE");
    await callStage("鍵チェーン保存", () => storage.set(
      StorageKeys.e2eeKeyChain,
      bytesToBase64(keyChain),
    ));
    const deviceSecret = sha256(keyChain);
    const confirmed = await callStage("E2EEログイン確定", () => transport.rpc({
      path: loginRoute?.path ?? loginPath, method: "confirmE2EELogin",
      endpoint: loginRoute?.endpoint, headers: loginRoute?.headers,
      argsSchema: ConfirmE2eeLoginArgs,
      args: { verifier, deviceSecret },
      resultSchema: ConfirmE2eeLoginResult, auth: false, signal,
    }));
    if (typeof confirmed === "string" && confirmed.length > 0) nextVerifier = confirmed;
  }
  if (!nextVerifier) nextVerifier = verifier;

  const finalResult = await callStage("認証コード後のログイン", () => transport.rpc({
    path: loginRoute?.path ?? loginPath, method: "loginV2",
    endpoint: loginRoute?.endpoint, headers: loginRoute?.headers,
    argsSchema: LoginArgs,
    args: {
      request: {
        type: 1,
        identityProvider: 1,
        keepLoggedIn: true,
        systemName: profile.systemName,
        certificate: result.certificate ?? certificate ?? undefined,
        verifier: nextVerifier,
        modelName: "AmeCall",
      },
    },
    resultSchema: LoginResultMessageSchema, auth: false, signal,
  }));
  if (finalResult?.certificate) {
    await callStage("証明書保存", () => storage.set(
      StorageKeys.certForEmail(email),
      finalResult.certificate,
    ));
  }
  const sessionInfo = sessionFromTokenV3(
    finalResult?.tokenV3IssueResult,
    finalResult?.authToken,
  );
  if (!sessionInfo.accessToken) {
    throw new AmeCallError("認証コード後のログイン応答にトークンがありません", { code: "PROTOCOL" });
  }
  return { ...sessionInfo, mid: finalResult?.mid ?? result.mid };
}

export { ConfirmE2eeLoginArgs, ConfirmE2eeLoginResult, decryptKeyChain, encryptLoginSecret, generateLoginKeyPair, x25519Pure };
