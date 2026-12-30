// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import assert from "node:assert/strict";
import test from "node:test";
import {
  buildRtp,
  parseRtp,
  sequenceAdd,
  sequenceDiff,
  timestampAdd,
  extendSequence,
} from "../src/media/rtp.mjs";
import {
  SrtpContext,
  SrtpAuthError,
  SrtpReplayError,
  aesCmKeystream,
  deriveSessionKeys,
} from "../src/media/srtp.mjs";
import {
  ReceptionStats,
  buildBye,
  buildReceiverReport,
  buildSenderReport,
  ntpFromUnixMs,
  ntpMiddle32,
  parseRtcp,
} from "../src/media/rtcp.mjs";

const hex = (s) => new Uint8Array(Buffer.from(s, "hex"));
const toHex = (b) => Buffer.from(b).toString("hex");

test("rtp build/parse roundtrip with csrc, extension, padding", () => {
  const packet = buildRtp({
    payloadType: 111,
    marker: true,
    sequenceNumber: 65535,
    timestamp: 0xfffffff0,
    ssrc: 0x11223344,
    csrc: [1, 2],
    extension: { profile: 0xbeef, data: hex("0102030405060708") },
    payload: hex("00aabbcc"),
    padding: 4,
  });
  const parsed = parseRtp(packet);
  assert.equal(parsed.marker, true);
  assert.equal(parsed.payloadType, 111);
  assert.equal(parsed.sequenceNumber, 65535);
  assert.equal(parsed.timestamp, 0xfffffff0);
  assert.equal(parsed.ssrc, 0x11223344);
  assert.deepEqual(parsed.csrc, [1, 2]);
  assert.equal(parsed.extension.profile, 0xbeef);
  assert.equal(toHex(parsed.extension.data), "0102030405060708");
  assert.equal(toHex(parsed.payload), "00aabbcc");
  assert.equal(parsed.paddingLength, 4);
  assert.equal(parsed.headerLength, 12 + 8 + 12);
});

test("rtp rejects truncated and bad padding", () => {
  assert.throws(() => parseRtp(hex("8000")), RangeError);
  const bad = buildRtp({
    payloadType: 0,
    sequenceNumber: 1,
    timestamp: 0,
    ssrc: 1,
    payload: hex("aabb"),
  });
  bad[0] |= 0x20;
  bad[bad.length - 1] = 99;
  assert.throws(() => parseRtp(bad), RangeError);
});

test("sequence and timestamp wraparound helpers", () => {
  assert.equal(sequenceAdd(65535, 1), 0);
  assert.equal(sequenceAdd(0, -1), 65535);
  assert.equal(sequenceDiff(0, 65535), 1);
  assert.equal(sequenceDiff(65535, 0), -1);
  assert.equal(timestampAdd(0xfffffff0, 960), 944);
  assert.equal(extendSequence(0, 65535), 65536);
  assert.equal(extendSequence(65535, 65536), 65535);
  assert.equal(extendSequence(5, 131070), 131077);
});

test("rfc3711 B.3 key derivation", () => {
  const masterKey = hex("e1f97a0d3e018be0d64fa32c06de4139");
  const masterSalt = hex("0ec675ad498afeebb6960b3aabe6");
  const keys = deriveSessionKeys(masterKey, masterSalt, {
    authKeyLength: 94,
  });
  assert.equal(toHex(keys.rtp.key), "c61e7a93744f39ee10734afe3ff7a087");
  assert.equal(toHex(keys.rtp.salt), "30cbbc08863d8c85d49db34a9ae1");
  assert.equal(
    toHex(keys.rtp.authKey),
    "cebe321f6ff7716b6fd4ab49af256a15" +
      "6d38baa48f0a0acf3c34e2359e6cdbce" +
      "e049646c43d9327ad175578ef7227098" +
      "6371c10c9a369ac2f94a8c5fbcdddc25" +
      "6d6e919a48b610ef17c2041e47403576" +
      "6b68642c59bbfc2f34db60dbdfb2",
  );
  const defaults = deriveSessionKeys(masterKey, masterSalt);
  assert.equal(defaults.rtp.authKey.length, 20);
  assert.equal(toHex(defaults.rtp.authKey), toHex(keys.rtp.authKey.subarray(0, 20)));
  assert.notEqual(toHex(defaults.rtcp.key), toHex(defaults.rtp.key));
});

test("rfc3711 B.2 AES-CM keystream", () => {
  const key = hex("2b7e151628aed2a6abf7158809cf4f3c");
  const iv = hex("f0f1f2f3f4f5f6f7f8f9fafbfcfd0000");
  const stream = aesCmKeystream(key, iv, 48);
  assert.equal(
    toHex(stream),
    "e03ead0935c95e80e166b16dd92b4eb4" +
      "d23513162b02d0f72a43a2fe4a5f97ab" +
      "41e95b3bb0a2e8dd477901e4fca894c0",
  );
});

const masterKey = hex("00112233445566778899aabbccddeeff");
const masterSalt = hex("102030405060708090a0b0c0d0e0");
const makePair = (opts = {}) => [
  new SrtpContext({ masterKey, masterSalt, ...opts }),
  new SrtpContext({ masterKey, masterSalt, ...opts }),
];
const rtp = (seq, payload = hex("00deadbeef"), extra = {}) =>
  buildRtp({
    payloadType: 111,
    sequenceNumber: seq,
    timestamp: seq * 960,
    ssrc: 0x01020304,
    payload,
    ...extra,
  });

test("srtp protect/unprotect roundtrip", () => {
  const [tx, rx] = makePair();
  for (let seq = 100; seq < 110; seq++) {
    const plain = rtp(seq);
    const wire = tx.protect(plain);
    assert.equal(wire.length, plain.length + 10);
    assert.notEqual(toHex(wire.subarray(12, 17)), toHex(plain.subarray(12, 17)));
    assert.deepEqual(rx.unprotect(wire), plain);
  }
});

test("srtp roundtrip with extension and padding", () => {
  const [tx, rx] = makePair();
  const plain = rtp(7, hex("00112233"), {
    csrc: [9],
    extension: { profile: 0xbeef, data: hex("01020304") },
    padding: 3,
  });
  assert.deepEqual(rx.unprotect(tx.protect(plain)), plain);
});

test("srtp ROC rollover in order and out of order", () => {
  const [tx, rx] = makePair();
  const wires = [65534, 65535, 0, 1, 2].map((seq) => tx.protect(rtp(seq)));
  for (const wire of wires) {
    assert.equal(parseRtp(rx.unprotect(wire)).sequenceNumber, parseRtp(wire).sequenceNumber);
  }
  const [tx2, rx2] = makePair();
  const w = [65534, 65535, 0, 1].map((seq) => tx2.protect(rtp(seq)));
  assert.deepEqual(rx2.unprotect(w[0]), rtp(65534));
  assert.deepEqual(rx2.unprotect(w[2]), rtp(0));
  assert.deepEqual(rx2.unprotect(w[1]), rtp(65535));
  assert.deepEqual(rx2.unprotect(w[3]), rtp(1));
});

test("srtp replay and too-old rejection", () => {
  const [tx, rx] = makePair();
  const first = tx.protect(rtp(10));
  rx.unprotect(first);
  assert.throws(() => rx.unprotect(first), SrtpReplayError);
  for (let seq = 11; seq < 200; seq++) rx.unprotect(tx.protect(rtp(seq)));
  assert.throws(() => rx.unprotect(first), SrtpReplayError);
});

test("srtp tamper detection does not poison state", () => {
  const [tx, rx] = makePair();
  const wire = tx.protect(rtp(42));
  const tamperedPayload = new Uint8Array(wire);
  tamperedPayload[14] ^= 1;
  assert.throws(() => rx.unprotect(tamperedPayload), SrtpAuthError);
  const tamperedHeader = new Uint8Array(wire);
  tamperedHeader[1] ^= 1;
  assert.throws(() => rx.unprotect(tamperedHeader), SrtpAuthError);
  const tamperedTag = new Uint8Array(wire);
  tamperedTag[tamperedTag.length - 1] ^= 1;
  assert.throws(() => rx.unprotect(tamperedTag), SrtpAuthError);
  assert.deepEqual(rx.unprotect(wire), rtp(42));
});

test("srtp wrong key fails authentication", () => {
  const [tx] = makePair();
  const rx = new SrtpContext({
    masterKey: hex("ffeeddccbbaa99887766554433221100"),
    masterSalt,
  });
  assert.throws(() => rx.unprotect(tx.protect(rtp(1))), SrtpAuthError);
});

test("srtcp roundtrip, replay, tamper", () => {
  const [tx, rx] = makePair();
  const report = buildReceiverReport({
    ssrc: 0x01020304,
    reports: [{ ssrc: 5, fractionLost: 13, cumulativeLost: -2, extendedHighestSeq: 70000, jitter: 480, lsr: 123, dlsr: 65536 }],
  });
  const wire = tx.protectRtcp(report);
  assert.equal(wire.length, report.length + 14);
  assert.deepEqual(rx.unprotectRtcp(wire), report);
  assert.throws(() => rx.unprotectRtcp(wire), SrtpReplayError);
  const wire2 = tx.protectRtcp(report);
  const tampered = new Uint8Array(wire2);
  tampered[10] ^= 1;
  assert.throws(() => rx.unprotectRtcp(tampered), SrtpAuthError);
  assert.deepEqual(rx.unprotectRtcp(wire2), report);
});

test("rtcp SR/RR/BYE compound roundtrip", () => {
  const sr = buildSenderReport({
    ssrc: 111,
    ntpTimestamp: { seconds: 3900000000, fraction: 0x80000000 },
    rtpTimestamp: 96000,
    packetCount: 100,
    octetCount: 16000,
    reports: [{ ssrc: 222, fractionLost: 0, cumulativeLost: 3, extendedHighestSeq: 65540, jitter: 240, lsr: 0, dlsr: 0 }],
  });
  const bye = buildBye({ ssrcs: [111, 222], reason: "done" });
  const compound = new Uint8Array(sr.length + bye.length);
  compound.set(sr);
  compound.set(bye, sr.length);
  const packets = parseRtcp(compound);
  assert.equal(packets.length, 2);
  assert.equal(packets[0].type, 200);
  assert.equal(packets[0].ssrc, 111);
  assert.equal(packets[0].ntpTimestamp.seconds, 3900000000);
  assert.equal(packets[0].packetCount, 100);
  assert.equal(packets[0].reports[0].cumulativeLost, 3);
  assert.equal(packets[0].reports[0].extendedHighestSeq, 65540);
  assert.equal(packets[1].type, 203);
  assert.deepEqual(packets[1].ssrcs, [111, 222]);
  assert.equal(packets[1].reason, "done");
  const rr = parseRtcp(buildReceiverReport({ ssrc: 9, reports: [] }))[0];
  assert.equal(rr.type, 201);
  assert.deepEqual(rr.reports, []);
});

test("reception stats loss, fraction, jitter, lsr/dlsr", () => {
  const stats = new ReceptionStats(0x01020304, 48000);

  const arrivals = [0, 21, 39, 82, 100];
  [0, 1, 2, 4, 5].forEach((seq, i) =>
    stats.update(seq, seq * 960, arrivals[i]),
  );
  stats.noteSenderReport(0x12345678, 90);
  const block = stats.reportBlock(1090);
  assert.equal(block.extendedHighestSeq, 5);
  assert.equal(block.cumulativeLost, 1);
  assert.equal(block.fractionLost, Math.floor(256 / 6));
  assert.ok(block.jitter > 0 && block.jitter < 200);
  assert.equal(block.lsr, 0x12345678);
  assert.equal(block.dlsr, 65536);
  const next = stats.reportBlock(1090);
  assert.equal(next.fractionLost, 0);
  assert.equal(next.cumulativeLost, 1);
});

test("ntp helpers", () => {
  const ntp = ntpFromUnixMs(0);
  assert.equal(ntp.seconds, 2208988800);
  assert.equal(ntp.fraction, 0);
  assert.equal(ntpMiddle32({ seconds: 0x12345678, fraction: 0x9abcdef0 }), 0x56789abc);
});
