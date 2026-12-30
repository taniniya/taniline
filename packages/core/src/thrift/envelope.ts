import { CompactType, decodeStruct, encodeStruct, struct, type TField } from "./compact.js";

export type MessageType = "call" | "reply";
const CALL = 1;
const REPLY = 2;

function writeVarint(value: number, out: number[]): void {
  if (!Number.isInteger(value) || value < 0 || value > 0x7fffffff) throw new RangeError("sequence id out of range");
  let n = value;
  while (n >= 0x80) { out.push((n & 0x7f) | 0x80); n >>>= 7; }
  out.push(n);
}
function readVarint(bytes: Uint8Array, state: { offset: number }): number {
  let value = 0;
  for (let shift = 0; shift <= 28; shift += 7) {
    if (state.offset >= bytes.length) throw new Error("truncated message header");
    const part = bytes[state.offset++]!;
    value |= (part & 0x7f) << shift;
    if ((part & 0x80) === 0) return value;
  }
  throw new Error("invalid message header varint");
}

/**
 * Compact message framing is described by the QR spec but its exact deployment
 * form is unverified. The default is Apache Compact Protocol's 0x82/version 1
 * header with a method name, message type, and sequence id.
 */
export function encodeMessage(method: string, messageType: MessageType, seqId: number, fields: TField[]): Uint8Array {
  const name = new TextEncoder().encode(method);
  const header = [0x82, ((messageType === "call" ? CALL : REPLY) << 5) | 1];
  writeVarint(seqId, header);
  writeVarint(name.length, header);
  header.push(...name);
  const body = encodeStruct(fields);
  const result = new Uint8Array(header.length + body.length);
  result.set(header); result.set(body, header.length);
  return result;
}

export function decodeMessage(bytes: Uint8Array): { method: string; messageType: MessageType; seqId: number; fields: TField[] } {
  const state = { offset: 0 };
  if (bytes[state.offset++] !== 0x82) throw new Error("invalid compact protocol id");
  const versionAndType = bytes[state.offset++];
  if (versionAndType === undefined || (versionAndType & 0x1f) !== 1) throw new Error("unsupported compact message version");
  const kind = versionAndType >>> 5;
  if (kind !== CALL && kind !== REPLY) throw new Error("unsupported compact message type");
  const seqId = readVarint(bytes, state);
  const size = readVarint(bytes, state);
  if (state.offset + size > bytes.length) throw new Error("truncated method name");
  const method = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(state.offset, state.offset + size));
  state.offset += size;
  const decoded = decodeStruct(bytes, state.offset);
  if (state.offset + decoded.bytesRead !== bytes.length) throw new Error("trailing bytes after message struct");
  return { method, messageType: kind === CALL ? "call" : "reply", seqId, fields: decoded.fields };
}

export function requestEnvelope(requestFields: TField[]): TField[] {
  return [{ id: 1, value: struct(requestFields) }];
}

export function unwrapRequest(fields: TField[]): TField[] {
  const field = fields.find((candidate) => candidate.id === 1);
  if (field?.value.type !== "struct") throw new Error("request envelope field 1 is missing or not a struct");
  return field.value.fields;
}

export function responseEnvelope(successFields: TField[]): TField[] {
  return [{ id: 0, value: struct(successFields) }];
}

export function unwrapResponse(fields: TField[]): { success?: TField[]; exception?: TField[] } {
  const success = fields.find((candidate) => candidate.id === 0);
  const exception = fields.find((candidate) => candidate.id === 1);
  if (success?.value.type === "struct") return { success: success.value.fields };
  if (exception?.value.type === "struct") return { exception: exception.value.fields };
  throw new Error("response envelope has neither success nor exception struct");
}
