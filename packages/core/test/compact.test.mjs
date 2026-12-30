import test from "node:test";
import assert from "node:assert/strict";
import {
  CompactType as C, ThriftDecodeError, encodeStruct, decodeStruct,
  bool, byte, i16, i32, i64, double, binary, str, list, struct,
} from "../dist/index.js";

const hex = (value) => Uint8Array.from(value.trim().split(/\s+/).map((part) => Number.parseInt(part, 16)));
const field = (id, value) => ({ id, value });
const vectors = [
  ["i32 1", [field(1, i32(1))], "15 02 00"],
  ["i32 -1", [field(1, i32(-1))], "15 01 00"],
  ["i32 300", [field(1, i32(300))], "15 d8 04 00"],
  ["string hi", [field(1, str("hi"))], "18 02 68 69 00"],
  ["bool true", [field(1, bool(true))], "11 00"],
  ["bool false", [field(1, bool(false))], "12 00"],
  ["field 2", [field(2, i32(1))], "25 02 00"],
  ["field 20", [field(20, i32(1))], "05 00 14 02 00"],
  ["list", [field(1, list(C.I32, [i32(1), i32(-1)]))], "19 25 02 01 00"],
  ["map", [field(1, { type: "map", keyType: C.BINARY, valueType: C.I32, entries: [[str("a"), i32(1)]] })], "1b 01 85 01 61 02 00"],
  ["empty map", [field(1, { type: "map", keyType: 0, valueType: 0, entries: [] })], "1b 00 00"],
  ["i64 1", [field(1, i64(1n))], "16 02 00"],
  ["empty struct", [], "00"],
];

for (const [name, fields, expected] of vectors) {
  test(`spec vector encodes and decodes: ${name}`, () => {
    assert.deepEqual(encodeStruct(fields), hex(expected));
    assert.deepEqual(decodeStruct(hex(expected)), { fields, bytesRead: hex(expected).length });
  });
}

test("nested struct, struct list, map struct values and set roundtrip", () => {
  const nested = struct([field(3, str("inside"))]);
  const values = [
    field(1, struct([field(2, nested)])),
    field(4, list(C.STRUCT, [nested, struct([])])),
    field(5, { type: "map", keyType: C.BINARY, valueType: C.STRUCT, entries: [[str("k"), nested]] }),
    field(6, { type: "set", elemType: C.I16, items: [i16(-7), i16(9)] }),
  ];
  assert.deepEqual(decodeStruct(encodeStruct(values)).fields, values);
});

test("double, binary, i64 boundaries and negative integer roundtrip", () => {
  const values = [
    field(1, double(-123.25)),
    field(2, binary(Uint8Array.of(0xff, 0x00, 0x81))),
    field(3, i64(-(1n << 63n))),
    field(4, i64((1n << 63n) - 1n)),
    field(5, byte(-128)), field(6, i16(-32768)), field(7, i32(-2147483648)),
  ];
  assert.deepEqual(decodeStruct(encodeStruct(values)).fields, values);
});

test("list size boundary headers 14, 15, and 16", () => {
  for (const size of [14, 15, 16]) {
    const fields = [field(1, list(C.BOOLEAN_TRUE, Array.from({ length: size }, (_, i) => bool(i % 2 === 0))))];
    assert.deepEqual(decodeStruct(encodeStruct(fields)).fields, fields);
  }
});

test("bool list and empty list, map, struct", () => {
  const fields = [
    field(1, list(C.BOOLEAN_TRUE, [bool(true), bool(false), bool(true)])),
    field(2, list(C.I32, [])),
    field(3, { type: "map", keyType: 0, valueType: 0, entries: [] }),
    field(4, struct([])),
  ];
  assert.deepEqual(decodeStruct(encodeStruct(fields)).fields, fields);
});

test("field gaps 15 and 16 use compact delta and long form", () => {
  const fields = [field(1, i32(4)), field(16, i32(5)), field(32, i32(6))];
  const encoded = encodeStruct(fields);
  assert.equal(encoded[0], 0x15);
  assert.equal(encoded[2], 0xf5); // gap 15: delta form
  assert.equal(encoded[4], 0x05); // gap 16: long form
  assert.deepEqual(decodeStruct(encoded).fields, fields);
});

test("decode reports truncated, unknown type, and oversized binary", () => {
  assert.throws(() => decodeStruct(hex("15 80")), ThriftDecodeError);
  assert.throws(() => decodeStruct(hex("0d 00")), ThriftDecodeError);
  assert.throws(() => decodeStruct(hex("18 81 80 80 08 00")), ThriftDecodeError);
});

test("encoding validates numeric and field id ranges", () => {
  assert.throws(() => encodeStruct([field(1, byte(128))]), RangeError);
  assert.throws(() => encodeStruct([field(1, i16(32768))]), RangeError);
  assert.throws(() => encodeStruct([field(1, i32(2147483648))]), RangeError);
  assert.doesNotThrow(() => encodeStruct([field(0, i32(0))]));
  assert.throws(() => encodeStruct([field(32768, i32(0))]), RangeError);
  assert.throws(() => encodeStruct([field(1, i64(1n << 63n))]), RangeError);
});
