import test from "node:test";
import assert from "node:assert/strict";
import {
  QrLoginClient, SecondaryQrCodeException, CompactType as C,
  bool, i32, i64, double, str, binary, encodeMessage, decodeMessage,
  requestEnvelope, responseEnvelope,
} from "../dist/index.js";

const f = (id, value) => ({ id, value });
const result = (method, fields, seqId) => encodeMessage(method, "reply", seqId, responseEnvelope(fields));
const map = (entries) => ({ type: "map", keyType: C.BINARY, valueType: C.BINARY, entries: entries.map(([k, v]) => [str(k), str(v)]) });

test("QR login completes seven stages with schema fields and polling", async () => {
  const calls = [];
  const polls = new Map();
  const sleepCalls = [];
  const transport = async (path, body, headers) => {
    const request = decodeMessage(body);
    calls.push({ path, headers, ...request });
    const wrapped = request.fields[0].value.fields;
    const session = wrapped.find((field) => field.id === 1)?.value;
    if (request.method !== "createSession") assert.equal(new TextDecoder().decode(session.value), "session-123");
    if (["checkQrCodeVerified", "checkPinCodeVerified"].includes(request.method)) {
      const count = (polls.get(request.method) ?? 0) + 1;
      polls.set(request.method, count);
      if (count === 1) throw new Error("synthetic long-poll timeout");
    }
    switch (request.method) {
      case "createSession": return result(request.method, [f(1, str("session-123"))], request.seqId);
      case "createQrCodeForSecure": return result(request.method, [f(1, str("https://qr.example/login?from=desktop")), f(2, i32(3)), f(3, i32(2)), f(4, binary(Uint8Array.of(9, 8, 7)))], request.seqId);
      case "checkQrCodeVerified": case "verifyCertificate": case "checkPinCodeVerified": return result(request.method, [], request.seqId);
      case "createPinCode": return result(request.method, [f(1, str("384201"))], request.seqId);
      case "qrCodeLoginV2ForSecure": {
        const finalFields = request.fields[0].value.fields;
        assert.equal(new TextDecoder().decode(finalFields.find((field) => field.id === 1).value.value), "session-123");
        assert.equal(new TextDecoder().decode(finalFields.find((field) => field.id === 2).value.value), "Workstation");
        assert.equal(new TextDecoder().decode(finalFields.find((field) => field.id === 3).value.value), "Model Z");
        assert.equal(finalFields.find((field) => field.id === 4).value.value, false);
        assert.deepEqual(finalFields.find((field) => field.id === 5).value.value, Uint8Array.of(9, 8, 7));
        return result(request.method, [
          f(1, str("cert-new")), f(2, str("access-old")),
          f(3, { type: "struct", fields: [f(1, str("access-new")), f(2, str("refresh")), f(3, i64(3600n)), f(4, { type: "struct", fields: [f(1, i64(10n)), f(2, i64(30n)), f(3, double(2)), f(4, double(0.1))] }), f(5, str("login-id")), f(6, i64(123n))] }),
          f(4, str("u-mid")), f(9, i64(456n)), f(10, map([["keyId", "k1"], ["encryptedKeyChain", "cipher"]])),
        ], request.seqId);
      }
      default: throw new Error(`unexpected method ${request.method}`);
    }
  };
  const client = new QrLoginClient(transport, { sleep: async (ms) => sleepCalls.push(ms), systemName: "Workstation", modelName: "Model Z", autoLoginIsRequired: false });
  let qrUrl; let pin;
  const loggedIn = await client.login({ onQrUrl: (url) => { qrUrl = url; }, onPinCode: (value) => { pin = value; } });
  assert.deepEqual(calls.map((call) => call.method), ["createSession", "createQrCodeForSecure", "checkQrCodeVerified", "checkQrCodeVerified", "verifyCertificate", "createPinCode", "checkPinCodeVerified", "checkPinCodeVerified", "qrCodeLoginV2ForSecure"]);
  assert.equal(calls[1].fields[0].value.fields[0].id, 1);
  assert.equal(new TextDecoder().decode(calls[1].fields[0].value.fields[0].value.value), "session-123");
  assert.equal(new URL(qrUrl).searchParams.get("e2eeVersion"), "1");
  assert.equal(new URL(qrUrl).searchParams.get("secret").length > 20, true);
  assert.equal(pin, "384201");
  assert.deepEqual(sleepCalls, [2000, 2000]);
  assert.equal(calls[2].path, "https://legy.line-apps.com/acct/lp/lgn/sq/v1");
  assert.equal(calls[2].headers["x-lst"], "150000");
  assert.equal(loggedIn.certificate, "cert-new");
  assert.equal(loggedIn.accessTokenV2, "access-old");
  assert.equal(loggedIn.tokenV3IssueResult.refreshToken, "refresh");
  assert.equal(loggedIn.mid, "u-mid");
  assert.equal(loggedIn.lastBindTimestamp, 456n);
  assert.equal(loggedIn.metaData.get("keyId"), "k1");
  assert.ok(loggedIn.qrSecretKey);
});

test("exception envelope becomes SecondaryQrCodeException", async () => {
  const transport = async (_path, body) => {
    const req = decodeMessage(body);
    return encodeMessage(req.method, "reply", req.seqId, [{ id: 1, value: { type: "struct", fields: [f(1, i32(101)), f(2, str("upgrade required"))] } }]);
  };
  await assert.rejects(new QrLoginClient(transport).login(), (error) => {
    assert.ok(error instanceof SecondaryQrCodeException);
    assert.equal(error.code, 101);
    assert.equal(error.alertMessage, "upgrade required");
    return true;
  });
});

test("QR poll stops after the server supplied maximum count", async () => {
  let pollCount = 0;
  const transport = async (_path, body) => {
    const req = decodeMessage(body);
    if (req.method === "checkQrCodeVerified") pollCount++;
    if (req.method === "checkQrCodeVerified") throw new Error("timeout");
    if (req.method === "createSession") return result(req.method, [f(1, str("s"))], req.seqId);
    return result(req.method, [f(1, str("https://qr.example")), f(2, i32(2)), f(3, i32(0)), f(4, str("n"))], req.seqId);
  };
  await assert.rejects(new QrLoginClient(transport, { sleep: async () => {} }).login(), /timeout/);
  assert.equal(pollCount, 2);
});

test("a prior certificate skips PIN stages and request wrapper is field 1", async () => {
  const seen = [];
  const transport = async (_path, body) => {
    const req = decodeMessage(body); seen.push(req);
    if (req.method === "createSession") return result(req.method, [f(1, str("s"))], req.seqId);
    if (req.method === "createQrCodeForSecure") return result(req.method, [f(1, str("https://qr.example")), f(2, i32(1)), f(3, i32(0)), f(4, str("nonce"))], req.seqId);
    if (req.method === "qrCodeLoginV2ForSecure") return result(req.method, [f(1, str("c")), f(4, str("m"))], req.seqId);
    return result(req.method, [], req.seqId);
  };
  await new QrLoginClient(transport, { certificate: "old-cert", systemName: "System", modelName: "Device", autoLoginIsRequired: true }).login();
  assert.deepEqual(seen.map((req) => req.method), ["createSession", "createQrCodeForSecure", "checkQrCodeVerified", "verifyCertificate", "qrCodeLoginV2ForSecure"]);
  const verify = seen.find((req) => req.method === "verifyCertificate").fields[0].value.fields;
  assert.equal(new TextDecoder().decode(verify[1].value.value), "old-cert");
  assert.deepEqual(seen[0].fields, requestEnvelope([]));
  const final = seen.at(-1).fields[0].value.fields;
  assert.equal(new TextDecoder().decode(final[1].value.value), "System");
  assert.equal(new TextDecoder().decode(final[2].value.value), "Device");
  assert.equal(final[3].value.value, true);
});
