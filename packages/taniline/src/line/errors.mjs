// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
export class AmeCallError extends Error {
  constructor(message, options = {}) {
    super(typeof message === "string" ? message : String(message ?? "不明なエラー"));
    if (!options || typeof options !== "object") options = {};
    this.name = "AmeCallError";
    this.code = options.code ?? "UNKNOWN";
    this.retryable = options.retryable ?? false;
    if (options.cause !== undefined) this.cause = options.cause;
    if (options.serverCode !== undefined) this.serverCode = options.serverCode;
    if (options.serverReason !== undefined) this.serverReason = options.serverReason;
    if (options.method !== undefined) this.method = options.method;
    if (options.path !== undefined) this.path = options.path;
    if (options.httpStatus !== undefined) this.httpStatus = options.httpStatus;
    if (options.responseExcerpt !== undefined) this.responseExcerpt = options.responseExcerpt;
  }
}

export function invalidArgument(message) {
  return new AmeCallError(message, { code: "INVALID_ARGUMENT" });
}

export function abortedError(cause) {
  return new AmeCallError("操作が中断されました", { code: "ABORTED", cause });
}

export function unsupportedError(message) {
  return new AmeCallError(message, { code: "UNSUPPORTED" });
}

export function isAbortError(error) {
  return error?.name === "AbortError" || error?.code === "ABORTED";
}

export function mapTalkErrorCode(serverCode) {
  switch (serverCode) {
    case 1:
    case 17:
    case 18:
    case 43:
    case 44:
    case 45:
    case 51:
    case 107:
    case 120:
      return { code: "AUTH", retryable: false };
    case 4:
    case 101:
      return { code: "NETWORK", retryable: true };
    case 37:
      return { code: "CALL_REJECTED", retryable: false };
    case 119:
      return { code: "AUTH", retryable: true };
    default:
      if (serverCode >= 81 && serverCode <= 100) {
        return { code: "E2EE", retryable: false };
      }
      return { code: "PROTOCOL", retryable: false };
  }
}

export function wrapError(error, fallbackCode = "UNKNOWN") {
  if (error instanceof AmeCallError) return error;
  if (isAbortError(error)) return abortedError(error);
  return new AmeCallError(error?.message ?? String(error), {
    code: fallbackCode,
    cause: error,
  });
}
