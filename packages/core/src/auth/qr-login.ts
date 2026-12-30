import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { bool, binary, str, type TField, type TValue } from "../thrift/compact.js";
import { decodeMessage, encodeMessage, requestEnvelope, unwrapResponse } from "../thrift/envelope.js";

export type QrHeaders = Record<string, string>;
export type QrTransport = (path: string, body: Uint8Array, headers: QrHeaders) => Promise<Uint8Array>;
export const SecondaryQrCodeErrorCode = {
  INTERNAL_ERROR: 0, ILLEGAL_ARGUMENT: 1, VERIFICATION_FAILED: 2,
  NOT_ALLOWED_QR_CODE_LOGIN: 3, VERIFICATION_NOTICE_FAILED: 4,
  RETRY_LATER: 5, INVALID_CONTEXT: 100, APP_UPGRADE_REQUIRED: 101,
} as const;
export type SecondaryQrCodeErrorCode = typeof SecondaryQrCodeErrorCode[keyof typeof SecondaryQrCodeErrorCode];

export class SecondaryQrCodeException extends Error {
  constructor(readonly code: number, readonly alertMessage: string) {
    super(alertMessage || `Secondary QR code login failed with code ${code}`);
    this.name = "SecondaryQrCodeException";
  }
}

export interface TokenV3IssueResult {
  accessToken?: string;
  refreshToken?: string;
  durationUntilRefreshInSec?: bigint;
  refreshApiRetryPolicy?: Record<string, number>;
  loginSessionId?: string;
  tokenIssueTimeEpochSec?: bigint;
}
export interface QrLoginResult {
  certificate: string;
  accessTokenV2: string;
  tokenV3IssueResult?: TokenV3IssueResult;
  mid: string;
  lastBindTimestamp?: bigint;
  metaData: Map<string, string>;
  /** Ephemeral key material for M3 key-chain decryption. Keep in memory; TODO M3. */
  qrSecretKey: KeyObject;
}
export interface QrLoginOptions {
  deviceType?: string;
  systemName?: string;
  modelName?: string;
  autoLoginIsRequired?: boolean;
  certificate?: string;
  host?: string;
  normalPath?: string;
  longPollPath?: string;
  headers?: QrHeaders | ((context: { longPoll: boolean; waitMillis: number }) => QrHeaders);
  headerBuilder?: (context: { longPoll: boolean; waitMillis: number; deviceType: string }) => QrHeaders;
  sleep?: (milliseconds: number) => Promise<void>;
  /** Unverified public-key representation in callbackUrl's `secret`; default is base64url. */
  secretEncoding?: "base64url" | "base64";
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const text = (fields: TField[], id: number): string | undefined => {
  const value = fields.find((field) => field.id === id)?.value;
  if (value?.type !== "binary") return undefined;
  return new TextDecoder().decode(value.value);
};
const bytes = (fields: TField[], id: number): Uint8Array | undefined => {
  const value = fields.find((field) => field.id === id)?.value;
  return value?.type === "binary" ? value.value : undefined;
};
const numeric = (fields: TField[], id: number): number | undefined => {
  const value = fields.find((field) => field.id === id)?.value;
  return value?.type === "i32" ? value.value : undefined;
};
const asString = (value: TValue | undefined): string | undefined => value?.type === "binary" ? new TextDecoder().decode(value.value) : undefined;
const asBigInt = (value: TValue | undefined): bigint | undefined => value?.type === "i64" ? value.value : value?.type === "i32" ? BigInt(value.value) : undefined;
const asNumber = (value: TValue | undefined): number | undefined => value?.type === "double" ? value.value : value?.type === "i64" ? Number(value.value) : value?.type === "i32" ? value.value : undefined;

export class QrLoginClient {
  private seqId = 0;
  private readonly deviceType: string;
  private readonly host: string;
  private readonly normalPath: string;
  private readonly longPollPath: string;
  private readonly sleep: (milliseconds: number) => Promise<void>;
  constructor(private readonly transport: QrTransport, private readonly options: QrLoginOptions = {}) {
    this.deviceType = options.deviceType ?? "DESKTOPWIN";
    this.host = (options.host ?? "https://legy.line-apps.com").replace(/\/$/, "");
    this.normalPath = options.normalPath ?? "/acct/lgn/sq/v1";
    this.longPollPath = options.longPollPath ?? "/acct/lp/lgn/sq/v1";
    this.sleep = options.sleep ?? defaultSleep;
  }

  private async call(method: string, fields: TField[], longPoll = false, intervalSec = 0): Promise<TField[]> {
    const path = `${this.host}${longPoll ? this.longPollPath : this.normalPath}`;
    const waitMillis = intervalSec * 1000;
    const context = { longPoll, waitMillis, deviceType: this.deviceType };
    // These candidate values are unverified per spec/03; callers can replace all headers.
    const headers = this.options.headerBuilder?.(context) ?? (typeof this.options.headers === "function"
      ? this.options.headers({ longPoll, waitMillis }) : this.options.headers) ?? {
      "Content-Type": "application/x-thrift; protocol=TCOMPACT", Accept: "application/x-thrift",
      "X-Line-Application": `${this.deviceType}\t26.0.0\tWindows\t10.0`, "x-lal": "ja_JP", "x-lhm": "POST",
      ...(longPoll ? { "x-lst": String(Math.max(waitMillis, 150000)) } : {}),
    };
    const body = encodeMessage(method, "call", ++this.seqId, requestEnvelope(fields));
    const responseBytes = await this.transport(path, body, headers);
    const response = decodeMessage(responseBytes);
    if (response.messageType !== "reply" || response.method !== method) throw new Error(`unexpected Thrift response for ${method}`);
    const wrapped = unwrapResponse(response.fields);
    if (wrapped.exception) {
      throw new SecondaryQrCodeException(numeric(wrapped.exception, 1) ?? -1, text(wrapped.exception, 2) ?? "");
    }
    return wrapped.success ?? [];
  }

  private async poll(method: string, authSessionId: string, maxCount: number, intervalSec: number): Promise<void> {
    for (let attempt = 0; attempt < Math.max(0, maxCount); attempt++) {
      try {
        await this.call(method, [{ id: 1, value: str(authSessionId) }], true, intervalSec);
        return;
      } catch (error) {
        if (error instanceof SecondaryQrCodeException) throw error;
        if (attempt + 1 >= maxCount) throw error;
      }
      if (attempt + 1 < maxCount && intervalSec > 0) await this.sleep(intervalSec * 1000);
    }
    throw new Error(`${method} polling limit reached (${maxCount})`);
  }

  async login(callbacks: { onQrUrl?: (url: string) => void; onPinCode?: (pin: string) => void } = {}): Promise<QrLoginResult> {
    // 1. createSession
    const session = await this.call("createSession", []);
    const authSessionId = text(session, 1);
    if (!authSessionId) throw new Error("createSession did not return authSessionId");

    // 2. createQrCodeForSecure and generate a fresh ephemeral X25519 key pair.
    const qr = await this.call("createQrCodeForSecure", [{ id: 1, value: str(authSessionId) }]);
    const callbackUrl = text(qr, 1);
    const maxCount = numeric(qr, 2) ?? 0;
    const intervalSec = numeric(qr, 3) ?? 0;
    const nonce = bytes(qr, 4);
    if (!callbackUrl || !nonce) throw new Error("createQrCodeForSecure response lacks callbackUrl or nonce");
    const keys = generateKeyPairSync("x25519");
    const publicDer = keys.publicKey.export({ format: "der", type: "spki" });
    const publicRaw = publicDer.subarray(publicDer.length - 32);
    const secret = publicRaw.toString(this.options.secretEncoding ?? "base64url");
    const url = new URL(callbackUrl);
    url.searchParams.set("secret", secret);
    url.searchParams.set("e2eeVersion", "1");
    callbacks.onQrUrl?.(url.toString());

    // 3. Wait for QR verification.
    await this.poll("checkQrCodeVerified", authSessionId, maxCount, intervalSec);

    // 4. Certificate verification is a required state transition. A rejected/invalid
    // certificate is expected to continue into PIN verification.
    let certificateAccepted = Boolean(this.options.certificate);
    try {
      await this.call("verifyCertificate", [
        { id: 1, value: str(authSessionId) },
        ...(this.options.certificate ? [{ id: 2, value: str(this.options.certificate) }] : []),
      ]);
    } catch (error) {
      if (!(error instanceof SecondaryQrCodeException)) throw error;
      certificateAccepted = false;
    }

    // 5-6. A supplied prior certificate is the spec's signal to skip PIN.
    if (!certificateAccepted) {
      const pinFields = await this.call("createPinCode", [{ id: 1, value: str(authSessionId) }]);
      const pin = text(pinFields, 1);
      if (!pin) throw new Error("createPinCode did not return pinCode");
      callbacks.onPinCode?.(pin);
      await this.poll("checkPinCodeVerified", authSessionId, maxCount, intervalSec);
    }

    // 7. The recovered schema says nonce is STRING (bytes in Compact Protocol).
    const result = await this.call("qrCodeLoginV2ForSecure", [
      { id: 1, value: str(authSessionId) },
      { id: 2, value: str(this.options.systemName ?? "TaniLine") },
      { id: 3, value: str(this.options.modelName ?? "TaniLine Client") },
      { id: 4, value: bool(this.options.autoLoginIsRequired ?? true) },
      { id: 5, value: binary(nonce) },
    ]);
    const metadata = result.find((field) => field.id === 10)?.value;
    const metaData = new Map<string, string>();
    if (metadata?.type === "map") for (const [key, value] of metadata.entries) {
      const k = asString(key); const v = asString(value); if (k !== undefined && v !== undefined) metaData.set(k, v);
    }
    const tokenField = result.find((field) => field.id === 3)?.value;
    let tokenV3IssueResult: TokenV3IssueResult | undefined;
    if (tokenField?.type === "struct") {
      const f = tokenField.fields;
      const retry = f.find((field) => field.id === 4)?.value;
      tokenV3IssueResult = {
        accessToken: text(f, 1), refreshToken: text(f, 2), durationUntilRefreshInSec: asBigInt(f.find((field) => field.id === 3)?.value),
        refreshApiRetryPolicy: retry?.type === "struct" ? Object.fromEntries(retry.fields.map((field) => [String(field.id), asNumber(field.value)]).filter((pair) => pair[1] !== undefined) as Array<[string, number]>) : undefined,
        loginSessionId: text(f, 5), tokenIssueTimeEpochSec: asBigInt(f.find((field) => field.id === 6)?.value),
      };
    }
    return {
      certificate: text(result, 1) ?? "", accessTokenV2: text(result, 2) ?? "", tokenV3IssueResult,
      mid: text(result, 4) ?? "", lastBindTimestamp: asBigInt(result.find((field) => field.id === 9)?.value),
      metaData, qrSecretKey: keys.privateKey,
    };
  }
}

/** Default HTTPS transport; tests should inject a mock QrTransport instead. */
export function createHttpsQrTransport(fetchImpl: typeof fetch = fetch): QrTransport {
  return async (path, body, headers) => {
    const response = await fetchImpl(path, { method: "POST", headers, body: new Blob([body.slice().buffer]) });
    if (!response.ok) throw new Error(`QR login HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  };
}
