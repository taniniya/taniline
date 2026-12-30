// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import { createECDH, createHmac, randomBytes } from "node:crypto";
import { decodeMessage, encodeMessage } from "../codec/protobuf.mjs";
import { concatBytes, utf8Decode, utf8Encode } from "../codec/bytes.mjs";
import { AmeCallError } from "../line/errors.mjs";

function invalidArgument(message, cause) {
  return new AmeCallError(message, { code: "INVALID_ARGUMENT", cause });
}

function protocolError(message, cause) {
  return new AmeCallError(message, { code: "PROTOCOL", cause });
}

function assertBytes(value, name, minLength = 1, maxLength = Infinity) {
  if (!(value instanceof Uint8Array) || value.length < minLength || value.length > maxLength) {
    const range = maxLength === Infinity ? `at least ${minLength}` : `${minLength}..${maxLength}`;
    throw invalidArgument(`${name} must be a Uint8Array of ${range} bytes`);
  }
  return value;
}

function assertPlainObject(value, name) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw invalidArgument(`${name} must be an object`);
  }
  return value;
}

export const PROTOCOL_CONSTANTS = Object.freeze({

  sendLabel: 0x0001,
  recvLabel: 0x0002,
  audioStreamLabel: 0x0003,

  bootstrapPrefixLength: 49,

  chunkLogical: "plaintext-length",

  hmacTagLength: 16,

  ivPattern: "seq-hi-even-lo-odd",

  msgIdCcBase: 0x2140,
  msgIds: Object.freeze({

    setup_req: 0x2144,
    setup_rsp: 0x2145,
    conn_req: 0x2146,
    conn_rsp: 0x2147,
    rel_req: 0x2148,
    rel_rsp: 0x2149,
    info_req: 0x214a,
    info_rsp: 0x214b,
    verify_req: 0x214c,
    verify_rsp: 0x214d,
    participate_req: 0x214e,
    participate_rsp: 0x214f,
    keepalive: 0x2150,
    exchange_app_str_data: 0x2151,
    subscribe_req: 0x2157,
  }),
  bodyTags: Object.freeze({
    exchange_app_str_data: 3,
    setup_req: 4,

    rel_req: 3,
    info_req: 3,
    info_rsp: 3,
    keepalive: 3,
    setup_rsp: 4,
    conn_req: 4,
    conn_rsp: 4,
    rel_rsp: 3,
    verify_req: 4,
    verify_rsp: 4,
    participate_req: 4,
    participate_rsp: 4,
    subscribe_req: 65,
  }),

  rtpPayloadType: 111,
  rtpExtensionProfile: 0x0240,
  audioPrefix: 0x00,
  groupPrefixFirst: 0x00,
  groupPrefixLater: 0x10,

  silenceOpus: Object.freeze([0xf8, 0xff, 0xfe]),
  svcAudio: "freecall.audio",
  svcGroupAudio: "groupcall.audio",
  defaultUserAgent: "Android..36..Pixel",
});

const HEADER_SCHEMA = {
  1: { name: "userId", type: "string" },
  2: { name: "msgId", type: "uint32" },
  3: { name: "uuid", type: "bytes" },
  4: { name: "userPub", type: "bytes" },
  5: { name: "timestamp1", type: "uint64" },
  6: { name: "timestamp2", type: "uint64" },
  7: { name: "createdAtMs", type: "uint64" },

  8: { name: "locNonce", type: "bytes" },
  9: { name: "rmtNonce", type: "bytes" },
  10: { name: "bodyTag", type: "uint32" },
};

const BODY_SCHEMA = {
  1: { name: "callUuid", type: "string" },
  2: { name: "name", type: "string" },
  3: { name: "paramsJson", type: "string" },
  4: { name: "deviceInfo", type: "string" },
  5: { name: "payload", type: "bytes" },
};

const ENVELOPE_SCHEMA = {
  1: { name: "header", type: "bytes" },
  13: { name: "body", type: "bytes" },
};

const MEDIA_RECORD_SCHEMA = {
  1: { name: "name", type: "string" },
  2: { name: "enabled", type: "bool" },
  3: { name: "bitrate", type: "uint32" },
  4: { name: "kind", type: "uint32" },
  5: { name: "rtpId", type: "uint32" },
  6: { name: "rtpPort", type: "uint32" },
  7: { name: "rtcpId", type: "uint32" },
  8: { name: "raw", type: "bytes" },
};

const OFFER_SCHEMA = {
  1: { name: "mediaPubKey", type: "bytes" },
  2: { name: "mediaKeyId", type: "uint32" },
  3: { name: "mediaNonce", type: "bytes" },
  4: { name: "mediaSecret", type: "bytes" },
  5: { name: "versionMajor", type: "uint32" },
  6: { name: "versionMode", type: "uint32" },
  7: { name: "media", type: "bytes", repeated: true },
};

export const PAYLOAD_SCHEMAS = Object.freeze({
  setup_req: {
    1: { name: "toMid", type: "string" },
    2: { name: "fromToken", type: "string" },
    3: { name: "svcId", type: "string" },
    4: { name: "tgtSvcId", type: "string" },
    5: { name: "offer", type: "bytes" },
    6: { name: "credential", type: "bytes" },
    7: { name: "userAgent", type: "string" },
    8: { name: "deviceId", type: "string" },
    9: { name: "fromZone", type: "string" },
    10: { name: "toZone", type: "string" },
    11: { name: "stid", type: "string" },
    12: { name: "encFromMid", type: "string" },
    13: { name: "encToMid", type: "string" },
    14: { name: "callType", type: "uint32" },
  },
  setup_rsp: {
    1: { name: "result", type: "int32" },
    2: { name: "relCode", type: "int32" },
    3: { name: "relPhrase", type: "string" },
    4: { name: "aliveRptInterval", type: "uint32" },
    5: { name: "noAnsToSec", type: "uint32" },
    6: { name: "maxDurSec", type: "uint32" },
    7: { name: "svcId", type: "string" },
    8: { name: "tgtSvcId", type: "string" },
    9: { name: "pt", type: "uint32" },
    10: { name: "cfgs", type: "bytes" },
    11: { name: "releaser", type: "string" },
    12: { name: "maxCallTimeSec", type: "uint32" },
  },
  conn_req: {
    1: { name: "answer", type: "bytes" },
    2: { name: "mChanId", type: "uint32" },
    3: { name: "mAddr", type: "bytes" },
    4: { name: "offer", type: "bytes" },
    5: { name: "svcId", type: "string" },
    6: { name: "tgtSvcId", type: "string" },
    7: { name: "devId", type: "string" },
    8: { name: "pt", type: "uint32" },
    9: { name: "netType", type: "uint32" },
    10: { name: "result", type: "int32" },
    11: { name: "relCode", type: "int32" },
    12: { name: "relPhrase", type: "string" },
  },
  conn_rsp: {
    1: { name: "result", type: "int32" },
    2: { name: "answer", type: "bytes" },
    3: { name: "svcId", type: "string" },
    4: { name: "tgtSvcId", type: "string" },
    5: { name: "offer", type: "bytes" },
  },
  rel_req: {
    1: { name: "reason", type: "string" },
    2: { name: "relCode", type: "int32" },
    3: { name: "releaser", type: "string" },
  },
  rel_rsp: {
    1: { name: "result", type: "int32" },
    2: { name: "relCode", type: "int32" },
    3: { name: "releaser", type: "string" },
  },
  info_req: {
    1: { name: "paramsJson", type: "string" },
  },
  info_rsp: {
    1: { name: "result", type: "int32" },
    2: { name: "paramsJson", type: "string" },
  },
  verify_req: {
    1: { name: "callId", type: "string" },
    2: { name: "credential", type: "bytes" },
    3: { name: "deviceId", type: "string" },
    4: { name: "userAgent", type: "string" },
    5: { name: "svcId", type: "string" },
    6: { name: "fromToken", type: "string" },
  },
  verify_rsp: {
    1: { name: "result", type: "int32" },
    2: { name: "relCode", type: "int32" },
    3: { name: "relPhrase", type: "string" },
    4: { name: "offer", type: "bytes" },
    5: { name: "aliveRptInterval", type: "uint32" },
  },
  participate_req: {
    1: { name: "roomId", type: "string" },
    2: { name: "token", type: "string" },
    3: { name: "offer", type: "bytes" },
    4: { name: "credential", type: "bytes" },
    5: { name: "userAgent", type: "string" },
    6: { name: "deviceId", type: "string" },
    7: { name: "fromZone", type: "string" },

    31: { name: "stid", type: "string" },
    32: { name: "gsid", type: "string" },
    33: { name: "gmsid", type: "string" },
    34: { name: "speaker", type: "bool" },
    51: { name: "svcId", type: "string" },
    52: { name: "tgtSvcId", type: "string" },
    162: { name: "subsType", type: "uint32" },
  },
  participate_rsp: {
    1: { name: "result", type: "int32" },
    2: { name: "relCode", type: "int32" },
    3: { name: "relPhrase", type: "string" },
    4: { name: "answer", type: "bytes" },
    5: { name: "mChanId", type: "uint32" },
    6: { name: "aliveRptInterval", type: "uint32" },
    7: { name: "role", type: "uint32" },
    8: { name: "memberMids", type: "string", repeated: true },
    9: { name: "offer", type: "bytes" },

    11: { name: "recvIds", type: "uint32", repeated: true },
    61: { name: "sendIds", type: "uint32", repeated: true },
  },
  keepalive: {
    1: { name: "timestampMs", type: "uint64" },
  },
  exchange_app_str_data: {
    1: { name: "paramsJson", type: "string" },
  },
});

const ADDR_SCHEMA = {
  1: { name: "ver", type: "uint32" },
  2: { name: "trpt", type: "uint32" },
  3: { name: "ip", type: "string" },
  4: { name: "ports", type: "uint32", repeated: true },
  5: { name: "port", type: "uint32" },
};

function hmac512(key, data) {
  return new Uint8Array(createHmac("sha512", key).update(data).digest());
}

function u32be(n) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n >>> 0);
  return b;
}

function u16be(n) {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, n & 0xffff);
  return b;
}

export function generateEphemeralKeypair() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    privateKey: new Uint8Array(ecdh.getPrivateKey()),
    publicKey: new Uint8Array(ecdh.getPublicKey(null, "compressed")),
  };
}

export function ecdhSecret(privateKey, peerPublicKey) {
  assertBytes(privateKey, "privateKey", 1, 64);
  assertBytes(peerPublicKey, "peerPublicKey", 33, 65);
  try {
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(Buffer.from(privateKey));
    return new Uint8Array(ecdh.computeSecret(Buffer.from(peerPublicKey)));
  } catch (err) {
    throw protocolError("ECDH key agreement failed", err);
  }
}

export function planetStage1(peerPub, localPub, secret) {
  assertBytes(peerPub, "peerPub");
  assertBytes(localPub, "localPub");
  assertBytes(secret, "secret");
  const prk = hmac512(peerPub, secret);
  return hmac512(prk, concatBytes(localPub, u32be(0)));
}

export function planetStage2(seed, stage1Out, label) {
  assertBytes(seed, "seed");
  assertBytes(stage1Out, "stage1Out");
  if (!Number.isInteger(label) || label < 0 || label > 0xffff) {
    throw invalidArgument("label must be an integer in 0..65535");
  }
  const prk = hmac512(seed, stage1Out);
  return hmac512(prk, concatBytes(u16be(label), u32be(0)));
}

export function splitTransportKeys(stage2Out) {
  assertBytes(stage2Out, "stage2Out", 64);
  return {
    aesKey: stage2Out.subarray(0, 16),
    ctrBase: stage2Out.subarray(16, 32),
    hmacKey: stage2Out.subarray(32, 64),
  };
}

export function deriveTransportKeys(input = {}) {
  assertPlainObject(input, "deriveTransportKeys input");
  const { localPub, peerPub, secret, seed } = input;
  const constants = input.constants ?? PROTOCOL_CONSTANTS;
  assertPlainObject(constants, "constants");
  const fwd1 = planetStage1(peerPub, localPub, secret);
  const rev1 = planetStage1(localPub, peerPub, secret);
  return {
    send: splitTransportKeys(planetStage2(seed, fwd1, constants.sendLabel)),
    recv: splitTransportKeys(planetStage2(seed, rev1, constants.recvLabel)),
  };
}

export function createOfferMaterial(rng = randomBytes) {
  if (typeof rng !== "function") throw invalidArgument("rng must be a function");
  const take = (length) => {
    let out;
    try {
      out = rng(length);
    } catch (err) {
      throw invalidArgument("rng failed", err);
    }
    if (!(out instanceof Uint8Array) || out.length !== length) {
      throw invalidArgument(`rng must return a ${length}-byte Uint8Array`);
    }
    return new Uint8Array(out);
  };
  const kp = generateEphemeralKeypair();
  const idBytes = take(4);
  return {
    keypair: kp,
    mediaPubKey: kp.publicKey,
    mediaKeyId: new DataView(idBytes.buffer).getUint32(0),
    mediaNonce: take(16),
    mediaSecret: take(30),
  };
}

export function encodeOffer(material, opts = {}) {
  assertPlainObject(material, "offer material");
  assertBytes(material.mediaPubKey, "mediaPubKey", 33, 33);
  assertBytes(material.mediaNonce, "mediaNonce");
  assertBytes(material.mediaSecret, "mediaSecret");
  const options = opts ?? {};
  assertPlainObject(options, "encodeOffer options");
  const mediaInput = options.media ?? [
    { name: "audio", enabled: true, bitrate: options.bitrate ?? 32000, kind: 1, rtpId: options.rtpId ?? 0, rtpPort: 0, rtcpId: options.rtcpId ?? 0 },
  ];
  if (!Array.isArray(mediaInput)) throw invalidArgument("media must be an array");
  try {
    const media = mediaInput.map((m) => {
      assertPlainObject(m, "media record");
      return encodeMessage(MEDIA_RECORD_SCHEMA, m);
    });
    return encodeMessage(OFFER_SCHEMA, {
      mediaPubKey: material.mediaPubKey,
      mediaKeyId: material.mediaKeyId,
      mediaNonce: material.mediaNonce,
      mediaSecret: material.mediaSecret,
      versionMajor: options.versionMajor ?? 1,
      versionMode: options.versionMode ?? 0,
      media,
    });
  } catch (err) {
    if (err instanceof AmeCallError) throw err;
    throw invalidArgument("offer encoding failed", err);
  }
}

export function decodeOffer(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) return null;
  let raw;
  try {
    raw = decodeMessage(OFFER_SCHEMA, bytes, { keepUnknown: true });
  } catch {
    return null;
  }
  return {
    mediaPubKey: raw.mediaPubKey ?? null,
    mediaKeyId: raw.mediaKeyId ?? 0,
    mediaNonce: raw.mediaNonce ?? null,
    mediaSecret: raw.mediaSecret ?? null,
    versionMajor: raw.versionMajor ?? 0,
    versionMode: raw.versionMode ?? 0,
    media: (raw.media ?? []).map((m) => {
      try {
        return decodeMessage(MEDIA_RECORD_SCHEMA, m);
      } catch {
        return { raw: m };
      }
    }),
  };
}

export function encodePlanetAddr(addr) {
  assertPlainObject(addr, "addr");
  try {
    return encodeMessage(ADDR_SCHEMA, addr);
  } catch (err) {
    throw invalidArgument("address encoding failed", err);
  }
}

export function decodePlanetAddr(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) return null;
  try {
    return decodeMessage(ADDR_SCHEMA, bytes);
  } catch {
    return null;
  }
}

function directionalMaster(from, to, ecdh, mode, constants) {
  switch (mode) {
    case "secret-sender":
      return from.mediaSecret;
    case "secret-receiver":
      return to.mediaSecret;
    case "sender-material": {
      const s1 = planetStage1(to.mediaPubKey, from.mediaPubKey, from.mediaSecret);
      return planetStage2(to.mediaNonce, s1, constants.sendLabel).subarray(0, 30);
    }
    case "sender-material-reverse-stage": {
      const s1 = planetStage1(from.mediaPubKey, to.mediaPubKey, from.mediaSecret);
      return planetStage2(from.mediaNonce, s1, constants.sendLabel).subarray(0, 30);
    }
    case "reverse-stage": {
      const s1 = planetStage1(from.mediaPubKey, to.mediaPubKey, ecdh);
      return planetStage2(from.mediaNonce, s1, constants.sendLabel).subarray(0, 30);
    }
    case "current":
    default: {
      const s1 = planetStage1(to.mediaPubKey, from.mediaPubKey, ecdh);
      return planetStage2(to.mediaNonce, s1, constants.sendLabel).subarray(0, 30);
    }
  }
}

export function deriveMediaKeys(input = {}) {
  assertPlainObject(input, "deriveMediaKeys input");
  const { local, peer } = input;
  const mode = input.mode ?? "audio-reverse-stage";
  const constants = input.constants ?? PROTOCOL_CONSTANTS;
  assertPlainObject(constants, "constants");
  if (typeof mode !== "string" || !MEDIA_KEY_MODES.includes(mode)) {
    throw invalidArgument(`unknown media key mode ${String(mode)}`);
  }
  assertPlainObject(local, "local offer material");
  assertPlainObject(peer, "peer offer material");
  assertBytes(local.mediaPubKey, "local.mediaPubKey", 33, 33);
  assertBytes(peer.mediaPubKey, "peer.mediaPubKey", 33, 33);
  const audio = mode.startsWith("audio-");
  const base = audio ? mode.slice("audio-".length) : mode === "auto" ? "current" : mode;
  const needsEcdh = base === "current" || base === "reverse-stage";
  let ecdh = null;
  if (needsEcdh) {
    ecdh = local.keypair
      ? ecdhSecret(local.keypair.privateKey, peer.mediaPubKey)
      : local.ecdhSecret;
    assertBytes(ecdh, "local keypair or ecdhSecret");
  }
  const finish = (master) => {
    assertBytes(master, "media master secret", 30);
    const m = new Uint8Array(master.subarray(0, 30));
    if (!audio) return m;
    if (!Number.isInteger(constants.audioStreamLabel) || constants.audioStreamLabel < 0 || constants.audioStreamLabel > 0xffff) {
      throw invalidArgument("audioStreamLabel must be an integer in 0..65535");
    }
    return hmac512(m, concatBytes(u16be(constants.audioStreamLabel), u32be(0))).subarray(0, 30);
  };
  return {
    mode,
    send: finish(directionalMaster(local, peer, ecdh, base, constants)),
    recv: finish(directionalMaster(peer, local, ecdh, base, constants)),
  };
}

export const MEDIA_KEY_MODES = Object.freeze([
  "current",
  "reverse-stage",
  "sender-material",
  "sender-material-reverse-stage",
  "audio-current",
  "audio-reverse-stage",
  "audio-sender-material",
  "audio-sender-material-reverse-stage",
  "secret-receiver",
  "secret-sender",
  "audio-secret-receiver",
  "audio-secret-sender",
  "auto",
]);

export function encodeCassiniMessage(input = {}) {
  assertPlainObject(input, "encodeCassiniMessage input");
  const { name, callUuid, deviceInfo, params } = input;
  const payload = input.payload ?? {};
  const header = input.header ?? {};
  if (typeof name !== "string" || name.length === 0) {
    throw invalidArgument("message name must be a non-empty string");
  }
  assertPlainObject(header, "header");
  const schema = PAYLOAD_SCHEMAS[name];
  if (!schema && !(payload instanceof Uint8Array)) {
    assertPlainObject(payload, "payload");
    if (Object.keys(payload).length > 0) {
      throw invalidArgument(`unknown cassini message ${name} requires a Uint8Array payload`);
    }
  }
  if (schema && !(payload instanceof Uint8Array)) assertPlainObject(payload, "payload");
  let paramsJson;
  if (params !== undefined && params !== null) {
    try {
      paramsJson = JSON.stringify(params);
    } catch (err) {
      throw invalidArgument("params must be JSON serializable", err);
    }
    if (paramsJson === undefined) throw invalidArgument("params must be JSON serializable");
  }
  try {
    const payloadBytes = payload instanceof Uint8Array
      ? payload
      : schema
        ? encodeMessage(schema, payload)
        : new Uint8Array(0);
    const now = Date.now();
    const headerBytes = encodeMessage(HEADER_SCHEMA, {
      userId: header.userId,
      msgId: header.msgId ?? PROTOCOL_CONSTANTS.msgIds[name] ?? PROTOCOL_CONSTANTS.msgIdCcBase,
      uuid: header.uuid,
      userPub: header.userPub,
      timestamp1: header.timestamp1 ?? BigInt(now),
      timestamp2: header.timestamp2 ?? BigInt(now),
      createdAtMs: header.createdAtMs ?? BigInt(now),
      locNonce: header.locNonce,
      rmtNonce: header.rmtNonce,
      bodyTag: header.bodyTag ?? PROTOCOL_CONSTANTS.bodyTags[name],
    });
    const bodyBytes = encodeMessage(BODY_SCHEMA, {
      callUuid,
      name,
      paramsJson,
      deviceInfo,
      payload: payloadBytes,
    });
    return encodeMessage(ENVELOPE_SCHEMA, { header: headerBytes, body: bodyBytes });
  } catch (err) {
    if (err instanceof AmeCallError) throw err;
    throw invalidArgument("cassini message encoding failed", err);
  }
}

function extractVarintList(bytes, fieldId) {
  const out = [];
  let pos = 0;
  const readVarint = (end) => {
    let shift = 0n;
    let value = 0n;
    for (let count = 0; count < 10; count++) {
      if (pos >= end) throw new RangeError("truncated varint");
      const b = bytes[pos++];
      value |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) return value;
      shift += 7n;
    }
    throw new RangeError("varint is too long");
  };
  while (pos < bytes.length) {
    const tag = readVarint(bytes.length);
    const id = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    if (wire === 0) {
      const v = readVarint(bytes.length);
      if (id === fieldId) out.push(Number(BigInt.asUintN(32, v)));
    } else if (wire === 2) {
      const len = Number(readVarint(bytes.length));
      if (!Number.isSafeInteger(len) || len < 0 || pos + len > bytes.length) {
        throw new RangeError("truncated length-delimited field");
      }
      const end = pos + len;
      if (id === fieldId) {
        while (pos < end) out.push(Number(BigInt.asUintN(32, readVarint(end))));
      } else {
        pos = end;
      }
    } else if (wire === 1) {
      if (pos + 8 > bytes.length) throw new RangeError("truncated fixed64 field");
      pos += 8;
    } else if (wire === 5) {
      if (pos + 4 > bytes.length) throw new RangeError("truncated fixed32 field");
      pos += 4;
    } else {
      throw new RangeError(`unsupported wire type ${wire}`);
    }
  }
  return out;
}

export function decodeCassiniMessage(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw invalidArgument("cassini message must be a Uint8Array");
  }
  try {
    const env = decodeMessage(ENVELOPE_SCHEMA, bytes, { keepUnknown: true });
    const header = env.header ? decodeMessage(HEADER_SCHEMA, env.header) : {};
    const body = env.body ? decodeMessage(BODY_SCHEMA, env.body) : {};
    const name = body.name ?? null;
    let payload = {};
    if (name && PAYLOAD_SCHEMAS[name] && body.payload) {
      payload = decodeMessage(PAYLOAD_SCHEMAS[name], body.payload, { keepUnknown: true });
      if (name === "participate_rsp") {
        if (!payload.recvIds?.length) payload.recvIds = extractVarintList(body.payload, 11);
        if (!payload.sendIds?.length) payload.sendIds = extractVarintList(body.payload, 61);
      }
    }
    return {
      name,
      header,
      callUuid: body.callUuid ?? null,
      deviceInfo: body.deviceInfo ?? null,
      params: body.paramsJson ? safeJson(body.paramsJson) : null,
      payload,
      payloadBytes: body.payload ?? new Uint8Array(0),
    };
  } catch (err) {
    if (err instanceof AmeCallError) throw err;
    throw protocolError("cassini message decoding failed", err);
  }
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function packetizeEas2(frameA, frameB, opts = {}) {
  const options = opts ?? {};
  if (typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("packetizeEas2 options must be an object");
  }
  const inputPrefixBytes = options.inputPrefixBytes ?? 0;
  if (!Number.isInteger(inputPrefixBytes) || inputPrefixBytes < 0) {
    throw new RangeError("inputPrefixBytes must be a non-negative integer");
  }
  const prefix = options.prefix ?? PROTOCOL_CONSTANTS.groupPrefixLater;
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 0xff) {
    throw new RangeError("prefix must be an integer in 0..255");
  }
  const a = stripPrefix(frameA, inputPrefixBytes);
  const b = stripPrefix(frameB, inputPrefixBytes);
  for (const f of [a, b]) {
    if (f.length < 1) throw new RangeError("empty opus frame");
    if ((f[0] & 3) !== 0) throw new RangeError("EAS2 input must be code-0 opus");
    if (f[0] & 4) throw new RangeError("EAS2 input must be mono");
  }
  const configA = a[0] >> 3;
  const configB = b[0] >> 3;
  if (configA !== configB) throw new RangeError("EAS2 frame TOC config mismatch");
  const durationUs = [10000, 20000, 40000, 60000][configA & 3];
  const celtDurationUs = [2500, 5000, 10000, 20000][configA & 3];
  const frameUs = configA >= 16 ? celtDurationUs : configA >= 12 ? [10000, 20000][configA & 1] : durationUs;
  if (frameUs !== 20000) throw new RangeError("EAS2 input must be 20ms frames");
  const isCelt = configA >= 16;
  const activity = options.activity;
  if (isCelt && (!Array.isArray(activity) || activity.length < 2)) {
    throw new RangeError("CELT EAS2 requires activity flags");
  }
  const toc = (a[0] & 0xfc) | 3;
  const bodyA = a.subarray(1);
  const bodyB = b.subarray(1);
  const vbr = bodyA.length !== bodyB.length;
  if (vbr && bodyA.length > 1275) throw new RangeError("EAS2 frame is too large to encode");
  const count = (vbr ? 0x80 : 0) | 2;
  const parts = [new Uint8Array([prefix, toc, count])];
  if (isCelt) {
    const bitmap = ((activity[0] ? 0x80 : 0) | (activity[1] ? 0x40 : 0)) & 0xff;
    parts.push(new Uint8Array([bitmap]));
  }
  if (vbr) parts.push(encodeOpusLength(bodyA.length));
  parts.push(bodyA, bodyB);
  return concatBytes(...parts);
}

export function depacketizeEas2(packet) {
  if (!(packet instanceof Uint8Array) || packet.length < 3) {
    throw new RangeError("EAS2 packet too short");
  }
  const prefix = packet[0];
  const toc = packet[1];
  if ((toc & 3) !== 3) throw new RangeError("EAS2 packet must be code-3");
  const config = toc >> 3;
  const isCelt = config >= 16;
  const countByte = packet[2];
  const count = countByte & 63;
  if (count !== 2) throw new RangeError(`EAS2 frame count ${count}`);
  const vbr = (countByte & 128) !== 0;
  const padded = (countByte & 64) !== 0;
  let pos = 3;
  let activity = null;
  if (isCelt) {
    if (pos >= packet.length) throw new RangeError("EAS2 truncated");
    const bitmap = packet[pos++];
    activity = [Boolean(bitmap & 0x80), Boolean(bitmap & 0x40)];
  }
  let paddingLength = 0;
  if (padded) {
    for (;;) {
      if (pos >= packet.length) throw new RangeError("EAS2 truncated padding length");
      const b = packet[pos++];
      paddingLength += b === 255 ? 254 : b;
      if (b !== 255) break;
      if (paddingLength > packet.length) throw new RangeError("EAS2 padding exceeds packet");
    }
  }
  const framesEnd = packet.length - paddingLength;
  if (framesEnd < pos) throw new RangeError("EAS2 padding exceeds packet");
  let lenA;
  if (vbr) {
    [lenA, pos] = readOpusLength(packet, pos);
    if (pos > framesEnd) throw new RangeError("EAS2 truncated");
  } else {
    lenA = (framesEnd - pos) / 2;
    if (!Number.isInteger(lenA)) throw new RangeError("EAS2 CBR payload does not divide");
  }
  const bodyA = packet.subarray(pos, pos + lenA);
  const bodyB = packet.subarray(pos + lenA, framesEnd);
  if (bodyA.length !== lenA || bodyB.length === 0) throw new RangeError("EAS2 truncated");
  const frameToc = toc & 0xfc;
  return {
    prefix,
    activity,
    frames: [
      concatBytes(new Uint8Array([frameToc]), bodyA),
      concatBytes(new Uint8Array([frameToc]), bodyB),
    ],
  };
}

function stripPrefix(frame, prefixBytes) {
  if (!(frame instanceof Uint8Array) || frame.length <= prefixBytes) {
    throw new RangeError("opus frame too short");
  }
  return frame.subarray(prefixBytes);
}

function encodeOpusLength(len) {
  if (len < 252) return new Uint8Array([len]);
  const first = 252 + ((len - 252) & 3);
  return new Uint8Array([first, (len - first) / 4]);
}

function readOpusLength(bytes, pos) {
  if (pos >= bytes.length) throw new RangeError("truncated opus length");
  let len = bytes[pos++];
  if (len >= 252) {
    if (pos >= bytes.length) throw new RangeError("truncated opus length");
    len += 4 * bytes[pos++];
  }
  return [len, pos];
}

export function parseCommParam(commParam) {
  if (!commParam) return {};
  if (typeof commParam === "object") {
    return Array.isArray(commParam) ? {} : { ...commParam };
  }
  if (typeof commParam !== "string") return {};
  try {
    const parsed = JSON.parse(commParam);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function mpkeyFromRoute(route) {
  const param = parseCommParam(route?.commParam);
  const mpkey = param.mpkey;
  if (mpkey instanceof Uint8Array) return new Uint8Array(mpkey);
  if (typeof mpkey !== "string" || mpkey.length === 0) return null;
  const decoded = new Uint8Array(Buffer.from(mpkey, "base64"));
  return decoded.length > 0 ? decoded : null;
}

export { utf8Decode, utf8Encode };
