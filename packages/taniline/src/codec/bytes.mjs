// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

function checkBytes(value, name) {
  if (!(value instanceof Uint8Array)) {
    throw new TypeError(`${name} must be a Uint8Array`);
  }
  return value;
}

export function concatBytes(...parts) {
  let total = 0;
  for (const part of parts) {
    checkBytes(part, "part");
    total += part.length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function equalBytes(a, b) {
  checkBytes(a, "a");
  checkBytes(b, "b");
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export function bytesToHex(bytes) {
  checkBytes(bytes, "bytes");
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

export function hexToBytes(hex) {
  if (typeof hex !== "string") throw new TypeError("hex must be a string");
  const clean = hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) {
    throw new TypeError("invalid hex string");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToBase64(bytes) {
  checkBytes(bytes, "bytes");
  if (typeof Buffer !== "undefined") return Buffer.from(bytes).toString("base64");
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(base64) {
  if (typeof base64 !== "string") throw new TypeError("base64 must be a string");
  const clean = base64.replace(/\s+/g, "");
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  const body = padding > 0 ? clean.slice(0, -padding) : clean;
  if (
    !/^[A-Za-z0-9+/_-]*$/.test(body) ||
    body.length % 4 === 1 ||
    (padding > 0 && (body.length + padding) % 4 !== 0) ||
    (padding === 1 && body.length % 4 !== 3) ||
    (padding === 2 && body.length % 4 !== 2)
  ) {
    throw new TypeError("invalid base64 string");
  }
  const standard = body.replace(/-/g, "+").replace(/_/g, "/");
  const padded = standard + "=".repeat((4 - (standard.length % 4)) % 4);
  if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(padded, "base64"));
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function utf8Encode(text) {
  if (typeof text !== "string") throw new TypeError("text must be a string");
  return textEncoder.encode(text);
}

export function utf8Decode(bytes) {
  checkBytes(bytes, "bytes");
  return textDecoder.decode(bytes);
}

export class ByteWriter {
  #chunks = [];
  #length = 0;

  get length() {
    return this.#length;
  }

  u8(value) {
    if (!Number.isInteger(value) || value < 0 || value > 255) {
      throw new RangeError("u8 value must be an integer in [0, 255]");
    }
    this.#chunks.push(Uint8Array.of(value));
    this.#length += 1;
    return this;
  }

  bytes(value) {
    checkBytes(value, "value");
    const copy = value.slice();
    this.#chunks.push(copy);
    this.#length += copy.length;
    return this;
  }

  varint(value) {
    let remaining;
    if (typeof value === "bigint") {
      remaining = value;
    } else if (Number.isSafeInteger(value)) {
      remaining = BigInt(value);
    } else {
      throw new TypeError("varint value must be a bigint or a safe integer");
    }
    if (remaining < 0n) throw new RangeError("varint must not be negative");
    if (remaining > 0xffffffffffffffffn) {
      throw new RangeError("varint exceeds 64 bits");
    }
    const bytes = [];
    do {
      let byte = Number(remaining & 0x7fn);
      remaining >>= 7n;
      if (remaining > 0n) byte |= 0x80;
      bytes.push(byte);
    } while (remaining > 0n);
    return this.bytes(Uint8Array.from(bytes));
  }

  finish() {
    return concatBytes(...this.#chunks);
  }
}

export class ByteReader {
  #bytes;
  #offset = 0;

  constructor(bytes) {
    this.#bytes = checkBytes(bytes, "bytes");
  }

  get offset() {
    return this.#offset;
  }

  get remaining() {
    return this.#bytes.length - this.#offset;
  }

  get eof() {
    return this.remaining === 0;
  }

  peek() {
    if (this.eof) throw new RangeError("unexpected end of input");
    return this.#bytes[this.#offset];
  }

  u8() {
    const value = this.peek();
    this.#offset += 1;
    return value;
  }

  bytes(length) {
    if (!Number.isSafeInteger(length) || length < 0 || length > this.remaining) {
      throw new RangeError("unexpected end of input");
    }
    const value = this.#bytes.slice(this.#offset, this.#offset + length);
    this.#offset += length;
    return value;
  }

  skip(length) {
    this.bytes(length);
    return this;
  }

  varint() {
    let result = 0n;
    let shift = 0n;
    for (let i = 0; i < 10; i++) {
      const byte = this.u8();
      if (i === 9 && byte > 1) throw new RangeError("varint exceeds 64 bits");
      result |= BigInt(byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) return result;
      shift += 7n;
    }
    throw new RangeError("varint is too long");
  }

  expectEnd() {
    if (!this.eof) throw new RangeError("trailing bytes after value");
  }
}
