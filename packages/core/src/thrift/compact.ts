export const CompactType = {
  STOP: 0,
  BOOLEAN_TRUE: 1,
  BOOLEAN_FALSE: 2,
  BYTE: 3,
  I16: 4,
  I32: 5,
  I64: 6,
  DOUBLE: 7,
  BINARY: 8,
  LIST: 9,
  SET: 10,
  MAP: 11,
  STRUCT: 12,
} as const;

export type TValue =
  | { type: "bool"; value: boolean }
  | { type: "byte" | "i16" | "i32"; value: number }
  | { type: "i64"; value: bigint }
  | { type: "double"; value: number }
  | { type: "binary"; value: Uint8Array }
  | { type: "list" | "set"; elemType: number; items: TValue[] }
  | { type: "map"; keyType: number; valueType: number; entries: Array<[TValue, TValue]> }
  | { type: "struct"; fields: TField[] };

export interface TField { id: number; value: TValue }

export class ThriftDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ThriftDecodeError";
  }
}

const MAX_BINARY = 16 * 1024 * 1024;
const MAX_COLLECTION = 1_000_000;
const I64_MIN = -(1n << 63n);
const I64_MAX = (1n << 63n) - 1n;

export const bool = (value: boolean): TValue => ({ type: "bool", value });
export const byte = (value: number): TValue => ({ type: "byte", value });
export const i16 = (value: number): TValue => ({ type: "i16", value });
export const i32 = (value: number): TValue => ({ type: "i32", value });
export const i64 = (value: bigint): TValue => ({ type: "i64", value });
export const double = (value: number): TValue => ({ type: "double", value });
export const binary = (value: Uint8Array): TValue => ({ type: "binary", value });
export const str = (value: string): TValue => binary(new TextEncoder().encode(value));
export const list = (elemType: number, items: TValue[]): TValue => ({ type: "list", elemType, items });
export const struct = (fields: TField[]): TValue => ({ type: "struct", fields });

const typeForValue = (value: TValue): number => {
  switch (value.type) {
    case "bool": return value.value ? CompactType.BOOLEAN_TRUE : CompactType.BOOLEAN_FALSE;
    case "byte": return CompactType.BYTE;
    case "i16": return CompactType.I16;
    case "i32": return CompactType.I32;
    case "i64": return CompactType.I64;
    case "double": return CompactType.DOUBLE;
    case "binary": return CompactType.BINARY;
    case "list": return CompactType.LIST;
    case "set": return CompactType.SET;
    case "map": return CompactType.MAP;
    case "struct": return CompactType.STRUCT;
  }
};

class Writer {
  readonly data: number[] = [];
  byte(value: number): void { this.data.push(value & 0xff); }
  raw(value: Uint8Array): void { for (const b of value) this.byte(b); }
  varint(value: bigint): void {
    if (value < 0n || value > 0xffff_ffff_ffff_ffffn) throw new RangeError("varint out of range");
    while (value >= 0x80n) { this.byte(Number(value & 0x7fn) | 0x80); value >>= 7n; }
    this.byte(Number(value));
  }
  zigzag(value: bigint): void { this.varint((value << 1n) ^ (value >> 63n)); }
  finish(): Uint8Array { return Uint8Array.from(this.data); }
}

function checkInteger(value: number, min: number, max: number, label: string): void {
  if (!Number.isInteger(value) || value < min || value > max) throw new RangeError(`${label} out of range`);
}

function writeValue(writer: Writer, value: TValue): void {
  switch (value.type) {
    case "bool": return;
    case "byte":
      checkInteger(value.value, -128, 127, "byte"); writer.byte(value.value); return;
    case "i16":
      checkInteger(value.value, -32768, 32767, "i16"); writer.zigzag(BigInt(value.value)); return;
    case "i32":
      checkInteger(value.value, -2147483648, 2147483647, "i32"); writer.zigzag(BigInt(value.value)); return;
    case "i64":
      if (value.value < I64_MIN || value.value > I64_MAX) throw new RangeError("i64 out of range");
      writer.zigzag(value.value); return;
    case "double": {
      const bytes = new Uint8Array(8); new DataView(bytes.buffer).setFloat64(0, value.value, true); writer.raw(bytes); return;
    }
    case "binary":
      if (value.value.byteLength > MAX_BINARY) throw new RangeError("binary too large");
      writer.varint(BigInt(value.value.byteLength)); writer.raw(value.value); return;
    case "struct": writeFields(writer, value.fields); return;
    case "list": case "set": {
      if (value.items.length > MAX_COLLECTION) throw new RangeError("collection too large");
      validateTypeId(value.elemType);
      if (value.items.length < 15) writer.byte((value.items.length << 4) | value.elemType);
      else { writer.byte(0xf0 | value.elemType); writer.varint(BigInt(value.items.length)); }
      for (const item of value.items) {
        if (value.elemType === CompactType.BOOLEAN_TRUE) {
          if (item.type !== "bool") throw new RangeError("boolean collection requires bool values");
          writer.byte(item.value ? CompactType.BOOLEAN_TRUE : CompactType.BOOLEAN_FALSE);
        } else {
          if (typeForValue(item) !== value.elemType) throw new RangeError("collection item type mismatch");
          writeValue(writer, item);
        }
      }
      return;
    }
    case "map": {
      if (value.entries.length > MAX_COLLECTION) throw new RangeError("map too large");
      writer.varint(BigInt(value.entries.length));
      if (value.entries.length === 0) return;
      validateTypeId(value.keyType); validateTypeId(value.valueType);
      writer.byte((value.keyType << 4) | value.valueType);
      for (const [key, item] of value.entries) {
        if (typeForValue(key) !== value.keyType || typeForValue(item) !== value.valueType) throw new RangeError("map entry type mismatch");
        if (key.type === "bool") writer.byte(key.value ? 1 : 2); else writeValue(writer, key);
        if (item.type === "bool") writer.byte(item.value ? 1 : 2); else writeValue(writer, item);
      }
    }
  }
}

function writeFields(writer: Writer, fields: TField[]): void {
  let previous = 0;
  for (const field of fields) {
    checkInteger(field.id, 1, 32767, "field id");
    const type = typeForValue(field.value);
    if (type === CompactType.BOOLEAN_TRUE || type === CompactType.BOOLEAN_FALSE) {
      // Boolean value is carried by the field header.
    }
    const delta = field.id - previous;
    if (delta >= 1 && delta <= 15) writer.byte((delta << 4) | type);
    else { writer.byte(type); writer.byte(field.id >>> 8); writer.byte(field.id); }
    if (field.value.type !== "bool") writeValue(writer, field.value);
    previous = field.id;
  }
  writer.byte(CompactType.STOP);
}

export function encodeStruct(fields: TField[]): Uint8Array {
  const writer = new Writer(); writeFields(writer, fields); return writer.finish();
}

class Reader {
  constructor(readonly bytes: Uint8Array, public offset: number) {}
  need(size: number): void { if (size < 0 || this.offset + size > this.bytes.length) throw new ThriftDecodeError("truncated input"); }
  byte(): number { this.need(1); return this.bytes[this.offset++]!; }
  varint(): bigint {
    let result = 0n;
    for (let shift = 0n; shift <= 63n; shift += 7n) {
      const b = this.byte(); result |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return result;
    }
    throw new ThriftDecodeError("invalid varint");
  }
  zigzag(): bigint { const n = this.varint(); return (n >> 1n) ^ -(n & 1n); }
  count(max: number, label: string): number {
    const n = this.varint(); if (n > BigInt(max)) throw new ThriftDecodeError(`${label} too large`); return Number(n);
  }
}

const KNOWN_TYPES = new Set<number>(Object.values(CompactType));
function validateTypeId(type: number): void {
  if (!Number.isInteger(type) || !KNOWN_TYPES.has(type) || type === CompactType.STOP) throw new RangeError(`unknown type id ${type}`);
}
function decodeType(reader: Reader, type: number): TValue {
  if (!KNOWN_TYPES.has(type) || type === CompactType.STOP) throw new ThriftDecodeError(`unknown type id ${type}`);
  switch (type) {
    case CompactType.BOOLEAN_TRUE: return bool(true);
    case CompactType.BOOLEAN_FALSE: return bool(false);
    case CompactType.BYTE: { const b = reader.byte(); return byte(b > 127 ? b - 256 : b); }
    case CompactType.I16: { const n = reader.zigzag(); if (n < -32768n || n > 32767n) throw new ThriftDecodeError("i16 out of range"); return i16(Number(n)); }
    case CompactType.I32: { const n = reader.zigzag(); if (n < -2147483648n || n > 2147483647n) throw new ThriftDecodeError("i32 out of range"); return i32(Number(n)); }
    case CompactType.I64: return i64(reader.zigzag());
    case CompactType.DOUBLE: {
      reader.need(8); const view = new DataView(reader.bytes.buffer, reader.bytes.byteOffset + reader.offset, 8); const n = view.getFloat64(0, true); reader.offset += 8; return double(n);
    }
    case CompactType.BINARY: {
      const length = reader.count(MAX_BINARY, "binary"); reader.need(length); const data = reader.bytes.slice(reader.offset, reader.offset + length); reader.offset += length; return binary(data);
    }
    case CompactType.STRUCT: return { type: "struct", fields: readFields(reader) };
    case CompactType.LIST: case CompactType.SET: {
      const header = reader.byte(); let elemType = header & 0x0f; let length = header >>> 4;
      if (length === 15) length = reader.count(MAX_COLLECTION, "collection");
      validateDecodedType(elemType);
      if (elemType === CompactType.BOOLEAN_FALSE) elemType = CompactType.BOOLEAN_TRUE;
      const items: TValue[] = [];
      for (let i = 0; i < length; i++) {
        if (elemType === CompactType.BOOLEAN_TRUE) {
          const booleanType = reader.byte();
          if (booleanType !== CompactType.BOOLEAN_TRUE && booleanType !== CompactType.BOOLEAN_FALSE) throw new ThriftDecodeError("invalid bool element");
          items.push(bool(booleanType === CompactType.BOOLEAN_TRUE));
        } else items.push(decodeType(reader, elemType));
      }
      return type === CompactType.LIST ? { type: "list", elemType, items } : { type: "set", elemType, items };
    }
    case CompactType.MAP: {
      const length = reader.count(MAX_COLLECTION, "map");
      if (length === 0) return { type: "map", keyType: 0, valueType: 0, entries: [] };
      const types = reader.byte(); const keyType = types >>> 4; const valueType = types & 0x0f;
      validateDecodedType(keyType); validateDecodedType(valueType);
      const entries: Array<[TValue, TValue]> = [];
      for (let i = 0; i < length; i++) entries.push([decodeMapValue(reader, keyType), decodeMapValue(reader, valueType)]);
      return { type: "map", keyType, valueType, entries };
    }
    default: throw new ThriftDecodeError(`unknown type id ${type}`);
  }
}
function validateDecodedType(type: number): void {
  if (!KNOWN_TYPES.has(type) || type === CompactType.STOP) throw new ThriftDecodeError(`unknown type id ${type}`);
}
function decodeMapValue(reader: Reader, type: number): TValue {
  if (type === CompactType.BOOLEAN_TRUE || type === CompactType.BOOLEAN_FALSE) {
    const actual = reader.byte(); if (actual !== 1 && actual !== 2) throw new ThriftDecodeError("invalid bool value"); return bool(actual === 1);
  }
  return decodeType(reader, type);
}
function readFields(reader: Reader): TField[] {
  const fields: TField[] = []; let previous = 0;
  while (true) {
    const header = reader.byte(); if (header === CompactType.STOP) return fields;
    const type = header & 0x0f; validateDecodedType(type);
    const delta = header >>> 4; let id: number;
    if (delta === 0) { id = (reader.byte() << 8) | reader.byte(); }
    else id = previous + delta;
    if (id <= 0 || id > 32767) throw new ThriftDecodeError("invalid field id");
    const value = type === CompactType.BOOLEAN_TRUE ? bool(true) : type === CompactType.BOOLEAN_FALSE ? bool(false) : decodeType(reader, type);
    fields.push({ id, value }); previous = id;
  }
}

export function decodeStruct(bytes: Uint8Array, offset = 0): { fields: TField[]; bytesRead: number } {
  if (!Number.isInteger(offset) || offset < 0 || offset > bytes.length) throw new ThriftDecodeError("invalid offset");
  const reader = new Reader(bytes, offset); const fields = readFields(reader);
  return { fields, bytesRead: reader.offset - offset };
}
