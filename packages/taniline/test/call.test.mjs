// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import test from "node:test";
import assert from "node:assert/strict";
import {
  PROTOCOL_CONSTANTS,
  answerCall,
  createOfferMaterial,
  decodeCassiniMessage,
  decodeOffer,
  decodePlanetFrame,
  depacketizeEas2,
  deriveMediaKeys,
  deriveTransportKeys,
  ecdhSecret,
  encodeCassiniMessage,
  encodeOffer,
  encodePlanetFrame,
  generateEphemeralKeypair,
  joinGroupCall,
  packetizeEas2,
  shuffleChunkHeader,
  startCall,
  unshuffleChunkHeader,
  encodeFixedHeader,
  decodeFixedHeader,
} from "../src/call/index.mjs";
import { buildRtp, parseRtp } from "../src/media/rtp.mjs";
import { SrtpContext } from "../src/media/srtp.mjs";

const LOCAL_MID = "u" + "a".repeat(32);
const PEER_MID = "u" + "b".repeat(32);
const CHAT_MID = "c" + "d".repeat(32);

function waitFor(cond, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      if (cond()) return resolve();
      if (Date.now() - start > timeoutMs) return reject(new Error("waitFor timeout"));
      setTimeout(tick, 10);
    };
    tick();
  });
}

async function* packetSource(packets) {
  for (const data of packets) yield { data, durationMs: 20 };
}

function collector() {
  const items = [];
  return { items, sink: { write: (v) => items.push(v) } };
}

const STABILITY = {
  jitterMinMs: 20,
  jitterMaxMs: 120,
  keepaliveMs: 60000,
  connectTimeoutMs: 2000,
  answerTimeoutMs: 3000,
  statsIntervalMs: 0,
  retry: { maxAttempts: 1, initialDelayMs: 10, maxDelayMs: 20 },
};

class MockBus {
  constructor() {
    this.sockets = new Map();
    this.nextPort = 40000;
  }
  createSocket() {
    const bus = this;
    const handlers = new Map();
    const socket = {
      port: null,
      on(event, fn) {
        if (!handlers.has(event)) handlers.set(event, []);
        handlers.get(event).push(fn);
        return socket;
      },
      emit(event, ...args) {
        for (const fn of handlers.get(event) ?? []) fn(...args);
      },
      bind(port, host, cb) {
        if (typeof host === "function") { cb = host; host = undefined; }
        socket.port = port || bus.nextPort++;
        bus.sockets.set(socket.port, socket);
        queueMicrotask(() => cb && cb());
      },
      send(data, port, host, cb) {
        const dest = bus.sockets.get(port);
        const copy = new Uint8Array(data);
        queueMicrotask(() => {
          if (dest) dest.emit("message", copy, { address: "127.0.0.1", port: socket.port });
          if (cb) cb();
        });
      },
      address() { return { port: socket.port }; },
      close() { bus.sockets.delete(socket.port); },
    };
    return socket;
  }
  factory() {
    return () => this.createSocket();
  }
}

class FakePlanetServer {
  constructor(mode = "direct") {
    this.mode = mode;
    this.keypair = generateEphemeralKeypair();
    this.material = createOfferMaterial();
    this.bus = new MockBus();
    this.socket = this.bus.createSocket();
    this.seq = 100;
    this.rtpSeq = 500;
    this.rtpTs = 1000;
    this.keys = null;
    this.client = null;
    this.clientOffer = null;
    this.sendSrtp = null;
    this.recvSrtp = null;
    this.receivedNames = [];
    this.echoed = 0;
    this.socket.on("message", (msg, rinfo) => this.#onMessage(new Uint8Array(msg), rinfo));
  }

  async listen() {
    await new Promise((resolve) => this.socket.bind(0, resolve));
    this.port = this.socket.address().port;
    return this.port;
  }

  route(extra = {}) {
    return {
      voipAddress: "127.0.0.1",
      voipUdpPort: this.port,
      commParam: JSON.stringify({
        mpkey: Buffer.from(this.keypair.publicKey).toString("base64"),
      }),
      fromToken: "route-token",
      fromZone: "zone-a",
      toZone: "zone-b",
      fakeCall: false,
      token: "group-token",
      ...extra,
    };
  }

  close() {
    try { this.socket.close(); } catch {}
  }

  #deriveKeys(clientPub, seed) {
    const secret = ecdhSecret(this.keypair.privateKey, clientPub);
    const swapped = {
      ...PROTOCOL_CONSTANTS,
      sendLabel: PROTOCOL_CONSTANTS.recvLabel,
      recvLabel: PROTOCOL_CONSTANTS.sendLabel,
    };
    this.keys = deriveTransportKeys({
      localPub: this.keypair.publicKey,
      peerPub: clientPub,
      secret,
      seed,
      constants: swapped,
    });
  }

  #setupMedia(mode) {
    const derived = deriveMediaKeys({
      local: this.material,
      peer: this.clientOffer,
      mode,
    });
    this.sendSrtp = new SrtpContext({
      masterKey: derived.send.subarray(0, 16),
      masterSalt: derived.send.subarray(16, 30),
    });
    this.recvSrtp = new SrtpContext({
      masterKey: derived.recv.subarray(0, 16),
      masterSalt: derived.recv.subarray(16, 30),
    });
  }

  #sendCassini(name, payload) {
    const plaintext = encodeCassiniMessage({
      name,
      payload,
      callUuid: "server-call",
      header: {
        userId: PEER_MID,
        uuid: new Uint8Array(16),
        userPub: this.keypair.publicKey,
        locNonce: new Uint8Array(16).fill(7),
      },
    });
    const frame = encodePlanetFrame({
      plaintext,
      keys: this.keys.send,
      sequence: this.seq++,
    });
    this.socket.send(frame, this.client.port, this.client.address);
  }

  #echoMedia(datagram) {
    const plain = this.recvSrtp.unprotect(datagram);
    const rtp = parseRtp(plain);
    const out = buildRtp({
      payloadType: rtp.payloadType,
      sequenceNumber: this.rtpSeq++ & 0xffff,
      timestamp: this.rtpTs,
      ssrc: 0x11223344,
      extension: { profile: PROTOCOL_CONSTANTS.rtpExtensionProfile, data: new Uint8Array(0) },
      payload: rtp.payload,
    });
    this.rtpTs = (this.rtpTs + (this.mode === "group" ? 1920 : 960)) >>> 0;
    this.echoed++;
    this.socket.send(this.sendSrtp.protect(out), this.client.port, this.client.address);
  }

  #onMessage(datagram, rinfo) {
    this.client = rinfo;
    if (this.keys && datagram.length >= 12 && (datagram[0] >> 6) === 2 && this.recvSrtp) {
      try {
        this.#echoMedia(datagram);
        return;
      } catch {}
    }
    let decoded;
    if (!this.keys) {
      const prefix = datagram.subarray(6, 6 + PROTOCOL_CONSTANTS.bootstrapPrefixLength);
      const clientPub = prefix.subarray(0, 33);
      const seed = prefix.subarray(33, 49);
      this.#deriveKeys(new Uint8Array(clientPub), new Uint8Array(seed));
      decoded = decodePlanetFrame(datagram, this.keys.recv, {
        bootstrapPrefixLength: PROTOCOL_CONSTANTS.bootstrapPrefixLength,
      });
    } else {
      try {
        decoded = decodePlanetFrame(datagram, this.keys.recv);
      } catch {
        if (this.recvSrtp) {
          try { this.#echoMedia(datagram); } catch {}
        }
        return;
      }
    }
    const msg = decodeCassiniMessage(decoded.plaintext);
    this.receivedNames.push(msg.name);
    if (msg.name === "setup_req") {
      this.clientOffer = decodeOffer(msg.payload.offer);
      this.#setupMedia("audio-reverse-stage");
      this.#sendCassini("setup_rsp", { result: 0, aliveRptInterval: 60 });
      if (this.mode === "direct") {
        setTimeout(() => {
          this.#sendCassini("conn_req", {
            answer: encodeOffer(this.material),
            mChanId: 9,
            result: 0,
          });
        }, 30);
      }
    } else if (msg.name === "verify_req") {
      this.#sendCassini("verify_rsp", { result: 0, aliveRptInterval: 60 });
    } else if (msg.name === "conn_req") {
      this.clientOffer = decodeOffer(msg.payload.answer);
      this.#setupMedia("audio-reverse-stage");
      this.#sendCassini("conn_rsp", {
        result: 0,
        answer: encodeOffer(this.material),
      });
    } else if (msg.name === "participate_req") {
      this.clientOffer = decodeOffer(msg.payload.offer);
      this.#setupMedia("audio-secret-sender");
      this.#sendCassini("participate_rsp", {
        result: 0,
        answer: encodeOffer(this.material),
        mChanId: 3,
        aliveRptInterval: 60,
        memberMids: [LOCAL_MID, PEER_MID],
        recvIds: [0x55667788, 0x55667789, 0x5566778a],
        sendIds: [0x99aabbcc, 0x99aabbcd],
      });
    }
  }
}

test("chunk header shuffle and fixed header roundtrip", () => {
  for (const v of [0, 1, 0x1d5, 0x7ff, 0x8000, 0xffff]) {
    assert.equal(unshuffleChunkHeader(shuffleChunkHeader(v)), v);
  }
  const fixed = decodeFixedHeader(
    encodeFixedHeader({ type: 1, flagA: 1, length: 1234, flagB: 0, sequence: 0x1abcd }),
  );
  assert.deepEqual(fixed, { type: 1, flagA: 1, length: 1234, flagB: 0, sequence: 0x1abcd });
});

test("transport and media key derivation mirror between peers", () => {
  const a = generateEphemeralKeypair();
  const b = generateEphemeralKeypair();
  const seed = new Uint8Array(16).fill(3);
  const secretA = ecdhSecret(a.privateKey, b.publicKey);
  const secretB = ecdhSecret(b.privateKey, a.publicKey);
  assert.deepEqual(secretA, secretB);
  const clientKeys = deriveTransportKeys({
    localPub: a.publicKey, peerPub: b.publicKey, secret: secretA, seed,
  });
  const swapped = {
    ...PROTOCOL_CONSTANTS,
    sendLabel: PROTOCOL_CONSTANTS.recvLabel,
    recvLabel: PROTOCOL_CONSTANTS.sendLabel,
  };
  const serverKeys = deriveTransportKeys({
    localPub: b.publicKey, peerPub: a.publicKey, secret: secretB, seed, constants: swapped,
  });
  assert.deepEqual(clientKeys.send.aesKey, serverKeys.recv.aesKey);
  assert.deepEqual(clientKeys.recv.aesKey, serverKeys.send.aesKey);

  const local = createOfferMaterial();
  const peer = createOfferMaterial();
  const peerView = { ...peer, keypair: peer.keypair };
  const localView = { ...local, keypair: local.keypair };
  for (const mode of [
    "current", "reverse-stage", "sender-material", "sender-material-reverse-stage",
    "audio-current", "audio-reverse-stage", "audio-sender-material",
    "audio-secret-sender", "audio-secret-receiver", "secret-sender",
  ]) {
    const mine = deriveMediaKeys({ local: localView, peer: peerView, mode });
    const theirs = deriveMediaKeys({ local: peerView, peer: localView, mode });
    assert.deepEqual(mine.send, theirs.recv, mode);
    assert.deepEqual(mine.recv, theirs.send, mode);
    assert.equal(mine.send.length, 30);
  }
});

test("cassini envelope roundtrip", () => {
  const bytes = encodeCassiniMessage({
    name: "participate_req",
    payload: { roomId: CHAT_MID, svcId: "groupcall.audio", subsType: 1, stid: "s1" },
    callUuid: "call-1",
    header: { userId: LOCAL_MID, uuid: new Uint8Array(16), userPub: new Uint8Array(33) },
  });
  const msg = decodeCassiniMessage(bytes);
  assert.equal(msg.name, "participate_req");
  assert.equal(msg.payload.roomId, CHAT_MID);
  assert.equal(msg.payload.svcId, "groupcall.audio");
  assert.equal(msg.payload.subsType, 1);
  assert.equal(msg.header.userId, LOCAL_MID);
  assert.equal(msg.header.msgId, PROTOCOL_CONSTANTS.msgIds.participate_req);
});

test("EAS2 packetize/depacketize CELT and SILK", () => {
  const celtA = new Uint8Array([0xf8, 1, 2, 3, 4]);
  const celtB = new Uint8Array([0xf8, 5, 6, 7]);
  const packed = packetizeEas2(celtA, celtB, { prefix: 0x00, activity: [true, false] });
  assert.equal(packed[0], 0x00);
  const out = depacketizeEas2(packed);
  assert.deepEqual(out.frames[0], celtA);
  assert.deepEqual(out.frames[1], celtB);
  assert.deepEqual(out.activity, [true, false]);

  const silkA = new Uint8Array([0x08, 9, 9, 9]);
  const silkB = new Uint8Array([0x08, 8, 8, 8]);
  const packedSilk = packetizeEas2(silkA, silkB, { prefix: 0x10 });
  const outSilk = depacketizeEas2(packedSilk);
  assert.deepEqual(outSilk.frames[0], silkA);
  assert.deepEqual(outSilk.frames[1], silkB);

  assert.throws(() => packetizeEas2(celtA, silkB, { activity: [true, true] }));
  assert.throws(() => packetizeEas2(celtA, celtB));
});

test("outgoing 1:1 call echoes opus through fake PLANET server", async () => {
  const server = new FakePlanetServer("direct");
  await server.listen();
  const marker = new Uint8Array([0xf8, 0xaa, 0xbb, 0xcc]);
  const { items, sink } = collector();
  const states = [];
  const session = startCall({
    localMid: LOCAL_MID,
    peerMid: PEER_MID,
    acquireRoute: async () => server.route(),
    audioMode: "opus",
    audioSource: packetSource([marker, marker, marker, marker, marker, marker]),
    audioSink: sink,
    stability: STABILITY,
    mediaInactivityMs: 0,
    socketFactory: server.bus.factory(),
  });
  session.on("state", (s) => states.push(s));
  try {
    await session.ready;
    await waitFor(() => items.some((p) => Buffer.from(p.data).equals(Buffer.from(marker))));
    assert.ok(states.includes("ringing"));
    assert.equal(session.state, "in-call");
    assert.ok(session.stats().packetsSent > 0);
    assert.ok(server.receivedNames.includes("setup_req"));
    assert.ok(server.receivedNames.includes("conn_rsp"));
  } finally {
    await session.hangup();
    server.close();
  }
  const ended = await session.ended;
  assert.equal(ended.by, "local");
});

test("retry before ringing with fresh route, no retry after ringing", async () => {
  const server = new FakePlanetServer("direct");
  await server.listen();
  const deadRoute = { ...server.route(), voipUdpPort: 49999 };
  let acquireCount = 0;
  const { sink } = collector();
  const session = startCall({
    localMid: LOCAL_MID,
    peerMid: PEER_MID,
    acquireRoute: async () => (++acquireCount === 1 ? deadRoute : server.route()),
    audioMode: "opus",
    audioSource: packetSource([new Uint8Array([0xf8, 1])]),
    audioSink: sink,
    stability: {
      ...STABILITY,
      connectTimeoutMs: 250,
      retry: { maxAttempts: 3, initialDelayMs: 10, maxDelayMs: 20 },
    },
    mediaInactivityMs: 0,
    socketFactory: server.bus.factory(),
  });
  try {
    await session.ready;
    assert.equal(acquireCount, 2);
  } finally {
    await session.hangup();
    server.close();
  }

  const silent = new FakePlanetServer("ringing-only");
  await silent.listen();
  let acquire2 = 0;
  const session2 = startCall({
    localMid: LOCAL_MID,
    peerMid: PEER_MID,
    acquireRoute: async () => {
      acquire2++;
      return silent.route();
    },
    audioMode: "opus",
    audioSource: packetSource([]),
    audioSink: collector().sink,
    stability: {
      ...STABILITY,
      answerTimeoutMs: 300,
      retry: { maxAttempts: 3, initialDelayMs: 10, maxDelayMs: 20 },
    },
    mediaInactivityMs: 0,
    socketFactory: silent.bus.factory(),
  });
  await assert.rejects(session2.ready, (err) => err.code === "CALL_TIMEOUT");
  assert.equal(acquire2, 1);
  silent.close();
});

test("incoming answer flow echoes opus", async () => {
  const server = new FakePlanetServer("answer");
  await server.listen();
  const marker = new Uint8Array([0xf8, 0x11, 0x22]);
  const { items, sink } = collector();
  const session = answerCall({
    localMid: LOCAL_MID,
    incoming: {
      callId: "call-42",
      callerMid: PEER_MID,
      route: server.route(),
      credential: new Uint8Array(32).fill(5),
      createdAt: Date.now(),
    },
    deviceId: Buffer.from(new Uint8Array(32).fill(9)).toString("base64"),
    audioMode: "opus",
    audioSource: packetSource([marker, marker, marker, marker]),
    audioSink: sink,
    stability: STABILITY,
    mediaInactivityMs: 0,
    socketFactory: server.bus.factory(),
  });
  try {
    await session.ready;
    await waitFor(() => items.some((p) => Buffer.from(p.data).equals(Buffer.from(marker))));
    assert.ok(server.receivedNames.includes("verify_req"));
    assert.ok(server.receivedNames.includes("conn_req"));
  } finally {
    await session.hangup();
    server.close();
  }
});

test("group join sends EAS2 and receives depacketized frames", async () => {
  const server = new FakePlanetServer("group");
  await server.listen();
  const marker = new Uint8Array([0xf8, 0xde, 0xad, 0xbe, 0xef]);
  const frames = Array.from({ length: 12 }, () => marker);
  const { items, sink } = collector();
  const participantsSeen = [];
  const session = joinGroupCall({
    localMid: LOCAL_MID,
    chatMid: CHAT_MID,
    acquireGroupRoute: async () => server.route(),
    audioMode: "opus",
    audioSource: packetSource(frames),
    audioSink: sink,
    stability: STABILITY,
    mediaInactivityMs: 0,
    socketFactory: server.bus.factory(),
  });
  session.on("participants", (p) => participantsSeen.push(p));
  try {
    await session.ready;
    await waitFor(() => items.some((p) => Buffer.from(p.data).equals(Buffer.from(marker))));
    assert.equal(session.kind, "group");
    assert.ok(server.receivedNames.includes("participate_req"));
  } finally {
    await session.hangup();
    server.close();
  }
});

test("PCM mode with injected codec and mute sends silence", async () => {
  const server = new FakePlanetServer("direct");
  await server.listen();
  const codec = {
    createEncoder: () => ({
      encode: (frame) => new Uint8Array([0xf8, frame.samples[0] & 0xff]),
    }),
    createDecoder: () => ({
      decode: (packet) => ({
        samples: new Int16Array(960).fill(packet ? packet[1] : 0),
        sampleRate: 48000,
        channels: 1,
      }),
    }),
  };
  async function* pcmSource() {
    for (let i = 0; i < 20; i++) {
      yield { samples: new Int16Array(960).fill(0x2a), sampleRate: 48000, channels: 1 };
    }
  }
  const { items, sink } = collector();
  const session = startCall({
    localMid: LOCAL_MID,
    peerMid: PEER_MID,
    acquireRoute: async () => server.route(),
    audioMode: "pcm",
    codec,
    audioSource: pcmSource(),
    audioSink: sink,
    stability: STABILITY,
    mediaInactivityMs: 0,
    socketFactory: server.bus.factory(),
  });
  try {
    await session.ready;
    await waitFor(() => items.some((f) => f.samples[0] === 0x2a));
    session.setMuted(true);
    assert.equal(session.muted, true);
    const before = items.length;
    await waitFor(() => items.length > before + 3);
    const tail = items.slice(-3);
    assert.ok(tail.every((f) => f.samples[0] === 0));
  } finally {
    await session.hangup();
    server.close();
  }
});
