// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import { ByteReader, ByteWriter, utf8Decode, utf8Encode } from "./bytes.mjs";

export const WireType = Object.freeze({
  VARINT: 0,
  FIXED64: 1,
  LENGTH_DELIMITED: 2,
  START_GROUP: 3,
  END_GROUP: 4,
  FIXED32: 5,
});

const TYPE_WIRE = {
  varint: WireType.VARINT,
  int32: WireType.VARINT,
  int64: WireType.VARINT,
  uint32: WireType.VARINT,
  uint64: WireType.VARINT,
  sint32: WireType.VARINT,
  sint64: WireType.VARINT,
  bool: WireType.VARINT,
  enum: WireType.VARINT,
  fixed64: WireType.FIXED64,
  sfixed64: WireType.FIXED64,
  double: WireType.FIXED64,
  string: WireType.LENGTH_DELIMITED,
  bytes: WireType.LENGTH_DELIMITED,
  message: WireType.LENGTH_DELIMITED,
  fixed32: WireType.FIXED32,
  sfixed32: WireType.FIXED32,
  float: WireType.FIXED32,
};

const PACKABLE = new Set(Object.keys(TYPE_WIRE).filter((type) => !["string", "bytes", "message"].includes(type)));

function normalizeDef(def, fallbackName) {
  if (typeof def === "string") return { name: fallbackName, type: def };
  if (!def || typeof def.type !== "string") throw new TypeError("invalid field definition");
  return { name: fallbackName, ...def };
}

function normalizeSchema(schema) {
  const source = schema?.fields ?? schema ?? {};
  if (Array.isArray(source)) {
    return source
      .map((def) => ({ ...normalizeDef(def, String(def.id)), id: def.id }))
      .sort((a, b) => a.id - b.id);
  }
  return Object.entries(source)
    .map(([id, def]) => ({ ...normalizeDef(def, id), id: Number(id) }))
    .sort((a, b) => a.id - b.id);
}

function wireTypeOf(def) {
  const wire = TYPE_WIRE[def.type];
  if (wire === undefined) throw new TypeError(`unknown protobuf type: ${def.type}`);
  return wire;
}

export function encodeVarint(value) {
  const writer = new ByteWriter();
  writer.varint(BigInt.asUintN(64, BigInt(value)));
  return writer.finish();
}

export function decodeVarint(bytes) {
  const reader = new ByteReader(bytes);
  const value = reader.varint();
  reader.expectEnd();
  return value;
}

function zigzag32(value) {
  return BigInt(((value << 1) ^ (value >> 31)) >>> 0);
}

function zigzag64(value) {
  const n = BigInt(value);
  return BigInt.asUintN(64, (n << 1n) ^ (n >> 63n));
}

function unzigzag(value) {
  return (value >> 1n) ^ -(value & 1n);
}

function writeTag(writer, fieldId, wireType) {
  writer.varint((BigInt(fieldId) << 3n) | BigInt(wireType));
}

function writeScalar(writer, def, value) {
  switch (def.type) {
    case "varint":
    case "uint64":
      writer.varint(BigInt.asUintN(64, BigInt(value)));
      return;
    case "int64":
    case "enum":
      writer.varint(BigInt.asUintN(64, BigInt(value)));
      return;
    case "int32":
      writer.varint(BigInt.asUintN(64, BigInt(value | 0)));
      return;
    case "uint32":
      writer.varint(BigInt(value >>> 0));
      return;
    case "sint32":
      writer.varint(zigzag32(value | 0));
      return;
    case "sint64":
      writer.varint(zigzag64(value));
      return;
    case "bool":
      writer.varint(value ? 1n : 0n);
      return;
    case "fixed32":
    case "sfixed32":
    case "float": {
      const bytes = new Uint8Array(4);
      const view = new DataView(bytes.buffer);
      if (def.type === "float") view.setFloat32(0, value, true);
      else if (def.type === "sfixed32") view.setInt32(0, value, true);
      else view.setUint32(0, value, true);
      writer.bytes(bytes);
      return;
    }
    case "fixed64":
    case "sfixed64":
    case "double": {
      const bytes = new Uint8Array(8);
      const view = new DataView(bytes.buffer);
      if (def.type === "double") view.setFloat64(0, value, true);
      else if (def.type === "sfixed64") view.setBigInt64(0, BigInt(value), true);
      else view.setBigUint64(0, BigInt(value), true);
      writer.bytes(bytes);
      return;
    }
    case "string": {
      const bytes = utf8Encode(String(value));
      writer.varint(bytes.length);
      writer.bytes(bytes);
      return;
    }
    case "bytes": {
      const bytes = value instanceof Uint8Array ? value : Uint8Array.from(value);
      writer.varint(bytes.length);
      writer.bytes(bytes);
      return;
    }
    case "message": {
      const bytes = encodeMessage(def.fields ?? def.schema, value ?? {});
      writer.varint(bytes.length);
      writer.bytes(bytes);
      return;
    }
    default:
      throw new TypeError(`unknown protobuf type: ${def.type}`);
  }
}

export function encodeMessage(schema, value) {
  const writer = new ByteWriter();
  for (const def of normalizeSchema(schema)) {
    const fieldValue = value?.[def.name] ?? value?.[def.id];
    if (fieldValue === undefined || fieldValue === null) continue;
    if (def.repeated) {
      const items = [...fieldValue];
      if (items.length === 0) continue;
      if (def.packed && PACKABLE.has(def.type)) {
        const inner = new ByteWriter();
        for (const item of items) writeScalar(inner, def, item);
        const bytes = inner.finish();
        writeTag(writer, def.id, WireType.LENGTH_DELIMITED);
        writer.varint(bytes.length);
        writer.bytes(bytes);
      } else {
        for (const item of items) {
          writeTag(writer, def.id, wireTypeOf(def));
          writeScalar(writer, def, item);
        }
      }
    } else {
      writeTag(writer, def.id, wireTypeOf(def));
      writeScalar(writer, def, fieldValue);
    }
  }
  return writer.finish();
}

function readScalar(reader, def) {
  switch (def.type) {
    case "varint":
    case "uint64":
      return reader.varint();
    case "int64":
      return BigInt.asIntN(64, reader.varint());
    case "int32":
    case "enum":
      return Number(BigInt.asIntN(32, reader.varint()));
    case "uint32":
      return Number(BigInt.asUintN(32, reader.varint()));
    case "sint32":
      return Number(unzigzag(reader.varint()));
    case "sint64":
      return unzigzag(reader.varint());
    case "bool":
      return reader.varint() !== 0n;
    case "fixed32":
    case "sfixed32":
    case "float": {
      const bytes = reader.bytes(4);
      const view = new DataView(bytes.buffer, bytes.byteOffset, 4);
      if (def.type === "float") return view.getFloat32(0, true);
      if (def.type === "sfixed32") return view.getInt32(0, true);
      return view.getUint32(0, true);
    }
    case "fixed64":
    case "sfixed64":
    case "double": {
      const bytes = reader.bytes(8);
      const view = new DataView(bytes.buffer, bytes.byteOffset, 8);
      if (def.type === "double") return view.getFloat64(0, true);
      if (def.type === "sfixed64") return view.getBigInt64(0, true);
      return view.getBigUint64(0, true);
    }
    case "string":
      return utf8Decode(reader.bytes(Number(reader.varint())));
    case "bytes":
      return reader.bytes(Number(reader.varint()));
    case "message":
      return decodeMessage(def.fields ?? def.schema, reader.bytes(Number(reader.varint())));
    default:
      throw new TypeError(`unknown protobuf type: ${def.type}`);
  }
}

function readUnknown(reader, wireType) {
  switch (wireType) {
    case WireType.VARINT:
      return reader.varint();
    case WireType.FIXED64:
      return reader.bytes(8);
    case WireType.LENGTH_DELIMITED:
      return reader.bytes(Number(reader.varint()));
    case WireType.FIXED32:
      return reader.bytes(4);
    default:
      throw new RangeError(`unsupported wire type: ${wireType}`);
  }
}

export function decodeMessage(schema, bytes, options = {}) {
  const defs = new Map(normalizeSchema(schema).map((def) => [def.id, def]));
  const reader = new ByteReader(bytes);
  const out = {};
  const unknown = [];
  while (!reader.eof) {
    const tag = reader.varint();
    const fieldId = Number(tag >> 3n);
    const wireType = Number(tag & 7n);
    if (fieldId === 0) throw new RangeError("invalid protobuf field id 0");
    const def = defs.get(fieldId);
    const packed =
      def?.repeated && PACKABLE.has(def.type) && wireType === WireType.LENGTH_DELIMITED;
    if (!def || (!packed && wireType !== wireTypeOf(def))) {
      const value = readUnknown(reader, wireType);
      if (options.keepUnknown) unknown.push({ field: fieldId, wireType, value });
      continue;
    }
    if (packed) {
      const inner = new ByteReader(reader.bytes(Number(reader.varint())));
      const items = out[def.name] ?? [];
      while (!inner.eof) items.push(readScalar(inner, def));
      out[def.name] = items;
    } else if (def.repeated) {
      (out[def.name] ??= []).push(readScalar(reader, def));
    } else {
      out[def.name] = readScalar(reader, def);
    }
  }
  if (options.keepUnknown && unknown.length > 0) out.$unknown = unknown;
  return out;
}
