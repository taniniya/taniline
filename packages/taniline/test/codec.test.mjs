// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import assert from "node:assert/strict";
import test from "node:test";

import {
  ByteReader,
  ByteWriter,
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  concatBytes,
  hexToBytes,
} from "../src/codec/bytes.mjs";
import {
  decodeMessage as decodeThriftMessage,
  decodeStruct,
  encodeMessage as encodeThriftMessage,
  encodeStruct,
} from "../src/codec/thrift-compact.mjs";
import { decodeMessage, encodeMessage } from "../src/codec/protobuf.mjs";

const u8 = (...values) => Uint8Array.from(values);

test("bytes helpers", () => {
  assert.deepEqual(concatBytes(u8(1, 2), u8(), u8(3)), u8(1, 2, 3));
  assert.equal(bytesToHex(u8(0xde, 0xad, 0x00, 0xff)), "dead00ff");
  assert.deepEqual(hexToBytes("0xdead00ff"), u8(0xde, 0xad, 0x00, 0xff));
  assert.equal(bytesToBase64(u8(1, 2, 3, 250)), "AQID+g==");
  assert.deepEqual(base64ToBytes("AQID+g=="), u8(1, 2, 3, 250));
  const writer = new ByteWriter().u8(0x82).varint(300n).bytes(u8(9));
  assert.deepEqual(writer.finish(), u8(0x82, 0xac, 0x02, 9));
  const reader = new ByteReader(u8(0x82, 0xac, 0x02, 9));
  assert.equal(reader.u8(), 0x82);
  assert.equal(reader.varint(), 300n);
  assert.deepEqual(reader.bytes(1), u8(9));
  assert.equal(reader.eof, true);
});

test("thrift compact known vectors", () => {
  assert.deepEqual(encodeStruct({ 1: { name: "n", type: "i32" } }, { n: 150 }), u8(0x15, 0xac, 0x02, 0));
  assert.deepEqual(
    encodeStruct({ 1: { name: "s", type: "string" } }, { s: "hi" }),
    u8(0x18, 2, 0x68, 0x69, 0),
  );
  assert.deepEqual(encodeStruct({ 1: { name: "b", type: "bool" } }, { b: true }), u8(0x11, 0));
  assert.deepEqual(encodeStruct({ 1: { name: "b", type: "bool" } }, { b: false }), u8(0x12, 0));
  assert.deepEqual(encodeStruct({ 1: { name: "b", type: "byte" } }, { b: -1 }), u8(0x13, 0xff, 0));
  assert.deepEqual(
    encodeStruct({ 1: { name: "d", type: "double" } }, { d: 1.5 }),
    u8(0x17, 0, 0, 0, 0, 0, 0, 0xf8, 0x3f, 0),
  );
  assert.deepEqual(
    encodeStruct({ 1: { name: "xs", type: "list", elem: { type: "i32" } } }, { xs: [1, 2, 3] }),
    u8(0x19, 0x35, 2, 4, 6, 0),
  );
  assert.deepEqual(
    encodeStruct(
      { 1: { name: "m", type: "map", key: { type: "string" }, value: { type: "i32" } } },
      { m: { a: 1 } },
    ),
    u8(0x1b, 1, 0x85, 1, 0x61, 2, 0),
  );
  assert.deepEqual(
    encodeStruct({ 20: { name: "n", type: "i32" } }, { n: 1 }),
    u8(0x05, 0x28, 2, 0),
  );
});

test("thrift compact i64 boundaries", () => {
  const schema = { 1: { name: "n", type: "i64" } };
  assert.deepEqual(
    encodeStruct(schema, { n: 9223372036854775807n }),
    u8(0x16, 0xfe, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01, 0),
  );
  assert.deepEqual(
    encodeStruct(schema, { n: -9223372036854775808n }),
    u8(0x16, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01, 0),
  );
  assert.deepEqual(decodeStruct(schema, encodeStruct(schema, { n: -1n })), { n: -1n });
  assert.throws(() => encodeStruct(schema, { n: 9223372036854775808n }), RangeError);
});

test("thrift compact roundtrip with nesting and collections", () => {
  const schema = {
    1: { name: "id", type: "i64" },
    2: { name: "name", type: "string" },
    3: {
      name: "items",
      type: "list",
      elem: {
        type: "struct",
        fields: {
          1: { name: "flag", type: "bool" },
          2: { name: "data", type: "binary" },
          3: { name: "scores", type: "set", elem: { type: "i16" } },
        },
      },
    },
    4: { name: "emptyList", type: "list", elem: { type: "string" } },
    5: { name: "emptyMap", type: "map", key: { type: "string" }, value: { type: "i32" } },
    6: { name: "counts", type: "map", key: { type: "i32" }, value: { type: "string" } },
    7: { name: "bools", type: "list", elem: { type: "bool" } },
    8: { name: "longList", type: "list", elem: { type: "byte" } },
  };
  const value = {
    id: -42n,
    name: "テスト",
    items: [
      { flag: true, data: u8(1, 2, 3), scores: new Set([-1, 2]) },
      { flag: false, data: u8(), scores: new Set() },
    ],
    emptyList: [],
    emptyMap: {},
    counts: new Map([[7, "seven"]]),
    bools: [true, false, true],
    longList: Array.from({ length: 15 }, (_, i) => i - 7),
  };
  assert.deepEqual(decodeStruct(schema, encodeStruct(schema, value)), value);
});

test("thrift compact skips unknown fields", () => {
  const full = {
    1: { name: "keep", type: "i32" },
    2: {
      name: "drop",
      type: "struct",
      fields: { 1: { name: "xs", type: "list", elem: { type: "string" } } },
    },
    3: { name: "alsoKeep", type: "string" },
  };
  const bytes = encodeStruct(full, { keep: 5, drop: { xs: ["a", "b"] }, alsoKeep: "x" });
  assert.deepEqual(decodeStruct({ 1: full[1], 3: full[3] }, bytes), { keep: 5, alsoKeep: "x" });
});

test("thrift compact message envelope", () => {
  const schema = { 1: { name: "n", type: "i32" } };
  const bytes = encodeThriftMessage({ name: "test", type: "call", seqId: 1, schema, value: { n: 150 } });
  assert.deepEqual(bytes, u8(0x82, 0x21, 1, 4, 0x74, 0x65, 0x73, 0x74, 0x15, 0xac, 0x02, 0));
  assert.deepEqual(decodeThriftMessage(bytes, schema), {
    name: "test",
    type: 1,
    seqId: 1,
    value: { n: 150 },
  });
  const raw = decodeThriftMessage(bytes);
  assert.equal(raw.name, "test");
  assert.deepEqual(raw.body, u8(0x15, 0xac, 0x02, 0));
});

test("protobuf known vectors", () => {
  assert.deepEqual(encodeMessage({ 1: { name: "n", type: "varint" } }, { n: 150n }), u8(0x08, 0x96, 0x01));
  assert.deepEqual(
    encodeMessage({ 2: { name: "s", type: "string" } }, { s: "testing" }),
    u8(0x12, 7, 0x74, 0x65, 0x73, 0x74, 0x69, 0x6e, 0x67),
  );
  assert.deepEqual(encodeMessage({ 3: { name: "n", type: "sint32" } }, { n: -1 }), u8(0x18, 0x01));
  assert.deepEqual(encodeMessage({ 3: { name: "n", type: "sint64" } }, { n: -2n }), u8(0x18, 0x03));
  assert.deepEqual(
    encodeMessage({ 1: { name: "n", type: "int32" } }, { n: -1 }),
    u8(0x08, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01),
  );
  assert.deepEqual(
    encodeMessage({ 4: { name: "n", type: "fixed32" } }, { n: 0xdeadbeef }),
    u8(0x25, 0xef, 0xbe, 0xad, 0xde),
  );
  assert.deepEqual(
    encodeMessage({ 5: { name: "d", type: "double" } }, { d: 1.5 }),
    u8(0x29, 0, 0, 0, 0, 0, 0, 0xf8, 0x3f),
  );
  assert.deepEqual(
    encodeMessage({ 6: { name: "xs", type: "int32", repeated: true, packed: true } }, { xs: [1, 2, 300] }),
    u8(0x32, 4, 1, 2, 0xac, 0x02),
  );
});

test("protobuf roundtrip with nesting and repeated fields", () => {
  const schema = {
    1: { name: "id", type: "int64" },
    2: { name: "name", type: "string" },
    3: { name: "data", type: "bytes" },
    4: { name: "ratio", type: "float" },
    5: { name: "big", type: "fixed64" },
    6: { name: "signed", type: "sfixed64" },
    7: { name: "ok", type: "bool" },
    8: { name: "tags", type: "string", repeated: true },
    9: { name: "nums", type: "sint32", repeated: true, packed: true },
    10: {
      name: "child",
      type: "message",
      fields: { 1: { name: "v", type: "uint32" } },
    },
    11: {
      name: "children",
      type: "message",
      repeated: true,
      fields: { 1: { name: "v", type: "uint32" } },
    },
  };
  const value = {
    id: -9223372036854775808n,
    name: "テスト",
    data: u8(9, 8, 7),
    ratio: 0.5,
    big: 18446744073709551615n,
    signed: -5n,
    ok: true,
    tags: ["a", "b"],
    nums: [-1, 0, 12345],
    child: { v: 4294967295 },
    children: [{ v: 1 }, { v: 2 }],
  };
  assert.deepEqual(decodeMessage(schema, encodeMessage(schema, value)), value);
  assert.deepEqual(decodeMessage(schema, u8()), {});
});

test("protobuf skips and keeps unknown fields", () => {
  const full = {
    1: { name: "keep", type: "int32" },
    2: { name: "drop", type: "string" },
    3: { name: "alsoKeep", type: "bool" },
  };
  const bytes = encodeMessage(full, { keep: 5, drop: "gone", alsoKeep: true });
  const partial = { 1: full[1], 3: full[3] };
  assert.deepEqual(decodeMessage(partial, bytes), { keep: 5, alsoKeep: true });
  assert.deepEqual(decodeMessage(partial, bytes, { keepUnknown: true }), {
    keep: 5,
    alsoKeep: true,
    $unknown: [{ field: 2, wireType: 2, value: u8(0x67, 0x6f, 0x6e, 0x65) }],
  });
});

test("protobuf packed and unpacked repeated decode both ways", () => {
  const packed = { 6: { name: "xs", type: "int32", repeated: true, packed: true } };
  const unpacked = { 6: { name: "xs", type: "int32", repeated: true } };
  assert.deepEqual(decodeMessage(unpacked, encodeMessage(packed, { xs: [1, 2, 300] })), { xs: [1, 2, 300] });
  assert.deepEqual(decodeMessage(packed, encodeMessage(unpacked, { xs: [1, 2, 300] })), { xs: [1, 2, 300] });
});
