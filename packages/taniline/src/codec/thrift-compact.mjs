// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import { ByteReader, ByteWriter, utf8Decode, utf8Encode } from "./bytes.mjs";

export const CompactType = Object.freeze({
  STOP: 0,
  TRUE: 1,
  FALSE: 2,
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
});

export const MessageType = Object.freeze({
  CALL: 1,
  REPLY: 2,
  EXCEPTION: 3,
  ONEWAY: 4,
});

const TYPE_TO_COMPACT = {
  bool: CompactType.TRUE,
  byte: CompactType.BYTE,
  i16: CompactType.I16,
  i32: CompactType.I32,
  i64: CompactType.I64,
  double: CompactType.DOUBLE,
  binary: CompactType.BINARY,
  string: CompactType.BINARY,
  list: CompactType.LIST,
  set: CompactType.SET,
  map: CompactType.MAP,
  struct: CompactType.STRUCT,
};

const MESSAGE_TYPE_NAMES = {
  call: MessageType.CALL,
  reply: MessageType.REPLY,
  exception: MessageType.EXCEPTION,
  oneway: MessageType.ONEWAY,
};

function normalizeDef(def, fallbackName) {
  if (typeof def === "string") return { name: fallbackName, type: def };
  if (!def || typeof def.type !== "string") throw new TypeError("invalid field definition");
  return { name: fallbackName, ...def };
}

function normalizeSchema(schema) {
  if (!schema) return [];
  const source = schema.fields ?? schema;
  if (Array.isArray(source)) {
    return source
      .map((def) => ({ ...normalizeDef(def, String(def.id)), id: def.id }))
      .sort((a, b) => a.id - b.id);
  }
  return Object.entries(source)
    .map(([id, def]) => ({ ...normalizeDef(def, id), id: Number(id) }))
    .sort((a, b) => a.id - b.id);
}

function compactTypeOf(def) {
  const type = TYPE_TO_COMPACT[def.type];
  if (type === undefined) throw new TypeError(`unknown thrift type: ${def.type}`);
  return type;
}

function elemDef(def) {
  return normalizeDef(def.elem ?? def.element, "elem");
}

function mapKeyDef(def) {
  return normalizeDef(def.key ?? def.keyType, "key");
}

function mapValueDef(def) {
  return normalizeDef(def.value ?? def.valueType, "value");
}

export function zigzagEncode(value) {
  const n = BigInt(value);
  return (n << 1n) ^ (n >> 63n);
}

export function zigzagDecode(value) {
  const n = BigInt(value);
  return (n >> 1n) ^ -(n & 1n);
}

function checkRange(value, min, max, type) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${type} out of range: ${value}`);
  }
}

function writeValue(writer, def, value) {
  switch (def.type) {
    case "bool":
      writer.u8(value ? CompactType.TRUE : CompactType.FALSE);
      return;
    case "byte":
      checkRange(value, -128, 127, "byte");
      writer.u8(value & 0xff);
      return;
    case "i16":
      checkRange(value, -32768, 32767, "i16");
      writer.varint(zigzagEncode(value));
      return;
    case "i32":
      checkRange(value, -2147483648, 2147483647, "i32");
      writer.varint(zigzagEncode(value));
      return;
    case "i64": {
      const n = BigInt(value);
      if (n < -(2n ** 63n) || n > 2n ** 63n - 1n) throw new RangeError(`i64 out of range: ${value}`);
      writer.varint(zigzagEncode(n));
      return;
    }
    case "double": {
      const bytes = new Uint8Array(8);
      new DataView(bytes.buffer).setFloat64(0, value, true);
      writer.bytes(bytes);
      return;
    }
    case "binary": {
      const bytes = value instanceof Uint8Array ? value : Uint8Array.from(value);
      writer.varint(bytes.length);
      writer.bytes(bytes);
      return;
    }
    case "string": {
      const bytes = utf8Encode(String(value));
      writer.varint(bytes.length);
      writer.bytes(bytes);
      return;
    }
    case "list":
    case "set": {
      const items = [...value];
      const elem = elemDef(def);
      const elemType = compactTypeOf(elem);
      if (items.length <= 14) {
        writer.u8((items.length << 4) | elemType);
      } else {
        writer.u8(0xf0 | elemType);
        writer.varint(items.length);
      }
      for (const item of items) writeValue(writer, elem, item);
      return;
    }
    case "map": {
      const entries = value instanceof Map ? [...value.entries()] : Object.entries(value);
      const key = mapKeyDef(def);
      const val = mapValueDef(def);
      writer.varint(entries.length);
      if (entries.length > 0) {
        writer.u8((compactTypeOf(key) << 4) | compactTypeOf(val));
        for (const [k, v] of entries) {
          writeValue(writer, key, coerceMapKey(key, k));
          writeValue(writer, val, v);
        }
      }
      return;
    }
    case "struct":
      writeStruct(writer, def.fields ?? def.schema, value ?? {});
      return;
    default:
      throw new TypeError(`unknown thrift type: ${def.type}`);
  }
}

function coerceMapKey(def, key) {
  if (def.type === "i64") return BigInt(key);
  if (["byte", "i16", "i32"].includes(def.type)) return Number(key);
  if (def.type === "bool") return key === true || key === "true";
  return key;
}

function writeStruct(writer, schema, value) {
  let lastId = 0;
  for (const def of normalizeSchema(schema)) {
    const fieldValue = value[def.name] ?? value[def.id];
    if (fieldValue === undefined || fieldValue === null) continue;
    let type = compactTypeOf(def);
    if (def.type === "bool") type = fieldValue ? CompactType.TRUE : CompactType.FALSE;
    const delta = def.id - lastId;
    if (delta > 0 && delta <= 15) {
      writer.u8((delta << 4) | type);
    } else {
      writer.u8(type);
      writer.varint(zigzagEncode(def.id));
    }
    lastId = def.id;
    if (def.type !== "bool") writeValue(writer, def, fieldValue);
  }
  writer.u8(CompactType.STOP);
}

export function encodeStruct(schema, value) {
  const writer = new ByteWriter();
  writeStruct(writer, schema, value ?? {});
  return writer.finish();
}

function readValue(reader, def) {
  switch (def.type) {
    case "bool":
      return reader.u8() === CompactType.TRUE;
    case "byte": {
      const byte = reader.u8();
      return byte > 127 ? byte - 256 : byte;
    }
    case "i16":
    case "i32":
      return Number(zigzagDecode(reader.varint()));
    case "i64":
      return zigzagDecode(reader.varint());
    case "double": {
      const bytes = reader.bytes(8);
      return new DataView(bytes.buffer, bytes.byteOffset, 8).getFloat64(0, true);
    }
    case "binary":
      return reader.bytes(Number(reader.varint()));
    case "string":
      return utf8Decode(reader.bytes(Number(reader.varint())));
    case "list":
    case "set": {
      const header = reader.u8();
      let size = header >> 4;
      if (size === 15) size = Number(reader.varint());
      const elem = elemDef(def);
      const items = [];
      for (let i = 0; i < size; i++) items.push(readValue(reader, elem));
      return def.type === "set" ? new Set(items) : items;
    }
    case "map": {
      const size = Number(reader.varint());
      const key = mapKeyDef(def);
      const val = mapValueDef(def);
      if (size === 0) return key.type === "string" ? {} : new Map();
      reader.u8();
      if (key.type === "string") {
        const out = {};
        for (let i = 0; i < size; i++) out[readValue(reader, key)] = readValue(reader, val);
        return out;
      }
      const out = new Map();
      for (let i = 0; i < size; i++) out.set(readValue(reader, key), readValue(reader, val));
      return out;
    }
    case "struct":
      return readStruct(reader, def.fields ?? def.schema);
    default:
      throw new TypeError(`unknown thrift type: ${def.type}`);
  }
}

function skipValue(reader, compactType) {
  switch (compactType) {
    case CompactType.TRUE:
    case CompactType.FALSE:
      return;
    case CompactType.BYTE:
      reader.skip(1);
      return;
    case CompactType.I16:
    case CompactType.I32:
    case CompactType.I64:
      reader.varint();
      return;
    case CompactType.DOUBLE:
      reader.skip(8);
      return;
    case CompactType.BINARY:
      reader.skip(Number(reader.varint()));
      return;
    case CompactType.LIST:
    case CompactType.SET: {
      const header = reader.u8();
      let size = header >> 4;
      if (size === 15) size = Number(reader.varint());
      const elemType = header & 0x0f;
      for (let i = 0; i < size; i++) skipCollectionElem(reader, elemType);
      return;
    }
    case CompactType.MAP: {
      const size = Number(reader.varint());
      if (size === 0) return;
      const header = reader.u8();
      for (let i = 0; i < size; i++) {
        skipCollectionElem(reader, header >> 4);
        skipCollectionElem(reader, header & 0x0f);
      }
      return;
    }
    case CompactType.STRUCT: {
      let lastId = 0;
      for (;;) {
        const header = reader.u8();
        if (header === CompactType.STOP) return;
        const type = header & 0x0f;
        const delta = header >> 4;
        lastId = delta === 0 ? Number(zigzagDecode(reader.varint())) : lastId + delta;
        if (type !== CompactType.TRUE && type !== CompactType.FALSE) skipValue(reader, type);
      }
    }
    default:
      throw new RangeError(`unknown compact type: ${compactType}`);
  }
}

function skipCollectionElem(reader, compactType) {
  if (compactType === CompactType.TRUE || compactType === CompactType.FALSE) {
    reader.skip(1);
    return;
  }
  skipValue(reader, compactType);
}

function typesMatch(def, compactType) {
  if (def.type === "bool") return compactType === CompactType.TRUE || compactType === CompactType.FALSE;
  if (def.type === "list" || def.type === "set") {
    return compactType === CompactType.LIST || compactType === CompactType.SET;
  }
  return compactTypeOf(def) === compactType;
}

function readStruct(reader, schema) {
  const defs = new Map(normalizeSchema(schema).map((def) => [def.id, def]));
  const out = {};
  let lastId = 0;
  for (;;) {
    const header = reader.u8();
    if (header === CompactType.STOP) return out;
    const compactType = header & 0x0f;
    const delta = header >> 4;
    const id = delta === 0 ? Number(zigzagDecode(reader.varint())) : lastId + delta;
    lastId = id;
    const def = defs.get(id);
    if (!def || !typesMatch(def, compactType)) {
      if (compactType !== CompactType.TRUE && compactType !== CompactType.FALSE) {
        skipValue(reader, compactType);
      }
      continue;
    }
    out[def.name] = def.type === "bool" ? compactType === CompactType.TRUE : readValue(reader, def);
  }
}

export function decodeStruct(schema, bytes) {
  const reader = new ByteReader(bytes);
  const value = readStruct(reader, schema);
  reader.expectEnd();
  return value;
}

export function encodeMessage({ name, type = "call", seqId = 0, schema, value }) {
  const writer = new ByteWriter();
  const typeId = typeof type === "string" ? MESSAGE_TYPE_NAMES[type] : type;
  if (!typeId) throw new TypeError(`unknown message type: ${type}`);
  writer.u8(0x82);
  writer.u8(0x01 | (typeId << 5));
  writer.varint(seqId);
  const nameBytes = utf8Encode(name);
  writer.varint(nameBytes.length);
  writer.bytes(nameBytes);
  if (schema) writeStruct(writer, schema, value ?? {});
  return writer.finish();
}

export function decodeMessage(bytes, schema) {
  const reader = new ByteReader(bytes);
  if (reader.u8() !== 0x82) throw new RangeError("invalid thrift compact protocol id");
  const versionAndType = reader.u8();
  if ((versionAndType & 0x1f) !== 0x01) throw new RangeError("unsupported thrift compact version");
  const type = versionAndType >> 5;
  const seqId = Number(reader.varint());
  const name = utf8Decode(reader.bytes(Number(reader.varint())));
  const result = { name, type, seqId };
  if (schema) {
    result.value = readStruct(reader, schema);
    reader.expectEnd();
  } else {
    result.body = reader.bytes(reader.remaining);
  }
  return result;
}
