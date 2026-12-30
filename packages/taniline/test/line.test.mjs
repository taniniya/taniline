// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, createHash, generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { decodeMessage, encodeMessage } from "../src/codec/thrift-compact.mjs";
import { createClient, getClientInternal } from "../src/line/client.mjs";
import { passwordLogin, qrLogin, x25519Pure } from "../src/line/login.mjs";
import {
  GetAllChatMidsResult,
  GetAllContactIdsResult,
  GetChatsResult,
  GetContactsV3Result,
  GetLastOpRevisionResult,
  GetProfileResult,
  GetRsaKeyInfoResult,
  LoginResultMessageSchema,
  MessageSchema,
  QrCreateCodeResult,
  QrCreatePinResult,
  QrCreateSessionResult,
  QrEmptyResult,
  ConfirmE2eeLoginArgs,
  LoginArgs,
  QrLoginResultSchema,
  QrSessionArgs,
  RefreshResult,
  SendMessageResult,
  SyncResult,
  TalkExceptionSchema,
  resultSchema,
} from "../src/line/schemas.mjs";
import { createMemoryStorage } from "../src/line/storage.mjs";
import { LineTransport } from "../src/line/transport.mjs";

test("Message schema matches spec/04 field ids", () => {
  assert.equal(MessageSchema[10].name, "text");
  assert.equal(MessageSchema[14].name, "hasContent");
  assert.equal(MessageSchema[15].name, "contentType");
  assert.equal(MessageSchema[18].name, "contentMetadata");
  assert.equal(MessageSchema[19].name, "sessionId");
  assert.equal(MessageSchema[20].name, "chunks");
  assert.equal(MessageSchema[21].name, "relatedMessageId");
  assert.equal(MessageSchema[22].name, "messageRelationType");
  assert.equal(MessageSchema[23].name, "readCount");
  assert.equal(MessageSchema[24].name, "relatedMessageServiceCode");
  assert.equal(MessageSchema[25].name, "appExtensionType");
  assert.equal(MessageSchema[27].name, "reactions");
  assert.equal(MessageSchema[28].name, "updatedTime");
});

function mockFetch(handler, calls = []) {
  return async (url, init) => {
    const request = init.body
      ? decodeMessage(new Uint8Array(init.body))
      : { name: url.endsWith("/LF1") ? "LF1" : "raw", seqId: 0 };
    const call = { url, headers: init.headers, method: request.name, seqId: request.seqId, body: init.body };
    calls.push(call);
    const out = await handler(call, calls);
    if (out?.httpStatus) {
      return new Response(out.body ?? "", { status: out.httpStatus, headers: out.headers });
    }
    const body = encodeMessage({
      name: request.name,
      type: "reply",
      seqId: request.seqId,
      schema: out.schema,
      value: out.value,
    });
    return new Response(body, { status: 200, headers: out.headers });
  };
}

const profileOk = {
  schema: GetProfileResult,
  value: { success: { mid: "u" + "a".repeat(32), displayName: "自分" } },
};
const lastRevOk = { schema: GetLastOpRevisionResult, value: { success: 10n } };
const emptySync = {
  schema: SyncResult,
  value: { success: { operationResponse: { operations: [], hasMoreOps: false } } },
};

function baseHandler(overrides = {}) {
  return (call) => {
    if (overrides[call.method]) return overrides[call.method](call);
    if (call.method === "getProfile") return profileOk;
    if (call.method === "getLastOpRevision") return lastRevOk;
    if (call.method === "sync") return emptySync;
    throw new Error(`unexpected method ${call.method}`);
  };
}

test("transportは共通ヘッダを付け、成功応答を返す", async () => {
  const calls = [];
  const transport = new LineTransport({
    device: "android-secondary",
    fetch: mockFetch(baseHandler(), calls),
  });
  transport.accessToken = "token-1";
  const profile = await transport.rpc({
    path: "/S4", method: "getProfile",
    argsSchema: { 1: { name: "syncReason", type: "i32" } },
    args: { syncReason: 2 },
    resultSchema: GetProfileResult,
    idempotent: true,
  });
  assert.equal(profile.displayName, "自分");
  const headers = calls[0].headers;
  assert.match(headers["x-line-application"], /^ANDROIDSECONDARY\t/);
  assert.equal(headers["x-line-access"], "token-1");
  assert.equal(headers["content-type"], "application/x-thrift; protocol=TCOMPACT");
  assert.equal(headers["x-lhm"], "POST");
  assert.ok(calls[0].url.endsWith("/S4"));
});

test("Thrift例外はAmeCallErrorへ正規化される", async () => {
  const transport = new LineTransport({
    fetch: mockFetch(() => ({
      schema: resultSchema({ name: "success", type: "string" }),
      value: { e: { code: 37, reason: "not allowed" } },
    })),
  });
  await assert.rejects(
    transport.rpc({
      path: "/V4", method: "acquireCallRoute",
      argsSchema: {}, args: {},
      resultSchema: resultSchema({ name: "success", type: "string" }),
    }),
    (error) => error.code === "CALL_REJECTED" && error.serverCode === 37,
  );
});

test("MUST_REFRESH_V3_TOKENでrefreshして1回だけ再送し、同時実行は1本化される", async () => {
  let refreshCount = 0;
  let profileCount = 0;
  const calls = [];
  const transport = new LineTransport({
    fetch: mockFetch((call) => {
      if (call.method === "getProfile") {
        profileCount++;
        if (call.headers["x-line-access"] !== "token-2") {
          return {
            schema: GetProfileResult,
            value: { e: { code: 119, reason: "must refresh" } },
          };
        }
        return profileOk;
      }
      throw new Error(`unexpected ${call.method}`);
    }, calls),
  });
  transport.accessToken = "token-1";
  transport.refreshHandler = async () => {
    refreshCount++;
    await new Promise((resolve) => setTimeout(resolve, 20));
    transport.accessToken = "token-2";
  };
  const rpc = () => transport.rpc({
    path: "/S4", method: "getProfile",
    argsSchema: { 1: { name: "syncReason", type: "i32" } },
    args: { syncReason: 2 },
    resultSchema: GetProfileResult,
  });
  const [a, b] = await Promise.all([rpc(), rpc()]);
  assert.equal(a.displayName, "自分");
  assert.equal(b.displayName, "自分");
  assert.equal(refreshCount, 1);
  assert.equal(profileCount, 4);
});

test("refresh RPCの応答を解釈できる", async () => {
  const { refreshAccessToken } = await import("../src/line/login.mjs");
  const transport = new LineTransport({
    fetch: mockFetch((call) => {
      assert.ok(call.url.endsWith("/EXT/auth/tokenrefresh/v1"));
      return {
        schema: RefreshResult,
        value: {
          success: {
            accessToken: "new-access",
            durationUntilRefreshInSec: 3600n,
            tokenIssueTimeEpochSec: 1700000000n,
            refreshToken: "new-refresh",
          },
        },
      };
    }),
  });
  const result = await refreshAccessToken(transport, "old-refresh");
  assert.equal(result.accessToken, "new-access");
  assert.equal(result.refreshToken, "new-refresh");
  assert.equal(result.expire, (1700000000 + 3600) * 1000);
});

test("QRログイン手順（ForSecure）をモックで通す", async () => {
  const calls = [];
  const seen = { qr: null, pin: null };
  const fetch = mockFetch(baseHandler({
    createSession: () => ({
      schema: QrCreateSessionResult,
      value: { success: { authSessionId: "session-1" } },
    }),
    createQrCodeForSecure: () => ({
      schema: QrCreateCodeResult,
      value: {
        success: {
          callbackUrl: "https://example.invalid/qr",
          longPollingMaxCount: 3,
          longPollingIntervalSec: 1,
          nonce: new Uint8Array(32).fill(7),
        },
      },
    }),
    checkQrCodeVerified: () => ({ schema: QrEmptyResult, value: { success: {} } }),
    verifyCertificate: () => ({
      schema: QrEmptyResult,
      value: { e: { code: 100, reason: "no certificate" } },
    }),
    createPinCode: () => ({
      schema: QrCreatePinResult,
      value: { success: { pinCode: "123456" } },
    }),
    checkPinCodeVerified: () => ({ schema: QrEmptyResult, value: { success: {} } }),
    qrCodeLoginV2ForSecure: () => ({
      schema: QrLoginResultSchema,
      value: {
        success: {
          certificate: "qr-cert",
          accessTokenV2: "access-v2",
          tokenV3IssueResult: {
            accessToken: "access-v3",
            refreshToken: "refresh-v3",
            durationUntilRefreshInSec: 3600n,
            tokenIssueTimeEpochSec: 1700000000n,
          },
          mid: "u" + "a".repeat(32),
        },
      },
    }),
  }), calls);
  const storage = createMemoryStorage();
  const client = createClient({ fetch, storage, syncPollMs: 5 });
  const result = await client.loginWithQR({
    onQr(url) {
      seen.qr = url;
    },
    onPin(pin) {
      seen.pin = pin;
    },
  });
  assert.equal(result.mid, "u" + "a".repeat(32));
  assert.match(seen.qr, /^https:\/\/example\.invalid\/qr\?secret=.+&e2eeVersion=1$/);
  assert.equal(seen.pin, "123456");
  assert.deepEqual(
    calls.map((c) => c.method).filter((m) => m !== "sync" && m !== "getLastOpRevision"),
    [
      "createSession",
      "createQrCodeForSecure",
      "checkQrCodeVerified",
      "verifyCertificate",
      "createPinCode",
      "checkPinCodeVerified",
      "qrCodeLoginV2ForSecure",
      "getProfile",
    ],
  );
  const saved = JSON.parse(await storage.get("taniline:session"));
  assert.equal(saved.accessToken, "access-v3");
  assert.equal(saved.refreshToken, "refresh-v3");
  assert.equal(await storage.get("taniline:qrCert"), "qr-cert");
  assert.equal(await storage.get("taniline:e2eeKeys:sqrPrivateKey"), null);
  await client.close();
});

test("パスワードログインはRSA暗号化して送信し、パスワードを保存しない", async () => {
  const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" });
  const toHex = (b64url) => Buffer.from(b64url, "base64url").toString("hex");
  let loginBody = null;
  const fetch = mockFetch(baseHandler({
    getRSAKeyInfo: () => ({
      schema: GetRsaKeyInfoResult,
      value: {
        success: {
          keynm: "key-1",
          nvalue: toHex(jwk.n),
          evalue: toHex(jwk.e),
          sessionKey: "session-key",
        },
      },
    }),
    loginV2: (call) => {
      loginBody = call;
      return {
        schema: LoginResultMessageSchema,
        value: {
          success: {
            authToken: "access-1",
            certificate: "cert-1",
            type: 1,
            mid: "u" + "a".repeat(32),
          },
        },
      };
    },
  }));
  const storage = createMemoryStorage();
  const client = createClient({ fetch, storage, syncPollMs: 5 });
  const result = await client.loginWithPassword({
    email: "user@example.invalid",
    password: "secret-password",
  });
  assert.equal(result.mid, "u" + "a".repeat(32));
  assert.ok(loginBody.url.endsWith("/api/v4p/rs"));
  assert.equal(await storage.get("taniline:cert:user@example.invalid"), "cert-1");
  const saved = await storage.get("taniline:session");
  assert.ok(!saved.includes("secret-password"));
  await client.close();
});

test("着信operationを解析し、秘密情報をイベントへ出さない", async () => {
  const caller = "u" + "b".repeat(32);
  let syncCount = 0;
  const fetch = mockFetch(baseHandler({
    sync: () => {
      syncCount++;
      if (syncCount === 1) {
        return {
          schema: SyncResult,
          value: {
            success: {
              operationResponse: {
                operations: [
                  {
                    revision: 11n,
                    createdTime: 1700000000000n,
                    type: 50,
                    param1: "call-notification-1",
                    param2: caller,
                    param3: JSON.stringify({
                      k: "CA",
                      n: "route-token",
                      vs: "call-id-1",
                      h: "192.0.2.1",
                      hv6: "2001:db8::1",
                      p: "12345",
                      vfz: "zone-from",
                      vtz: "zone-to",
                      vc: JSON.stringify({ mpkey: "abc" }),
                    }),
                  },
                ],
                hasMoreOps: false,
              },
            },
          },
        };
      }
      if (syncCount === 2) {
        return {
          schema: SyncResult,
          value: {
            success: {
              operationResponse: {
                operations: [
                  {
                    revision: 12n,
                    type: 51,
                    param1: "call-notification-1",
                    param2: caller,
                    param3: JSON.stringify({ vs: "call-id-1" }),
                  },
                ],
                hasMoreOps: false,
              },
            },
          },
        };
      }
      return emptySync;
    },
  }));
  const client = createClient({ fetch, storage: createMemoryStorage(), syncPollMs: 5 });
  const incomingPromise = new Promise((resolve) => client.once("call:incoming", resolve));
  const cancelPromise = new Promise((resolve) => client.once("call:cancel", resolve));
  await client.loginWithAuthToken("access-1");
  const incoming = await incomingPromise;
  assert.equal(incoming.from, caller);
  assert.equal(incoming.kind, "audio");
  assert.deepEqual(Object.keys(incoming).sort(), ["from", "id", "kind", "receivedAt"]);
  const internal = getClientInternal(client).getIncoming(incoming.id);
  assert.equal(internal.callId, "call-id-1");
  assert.equal(internal.route.voipAddress, "192.0.2.1");
  assert.equal(internal.route.voipUdpPort, 12345);
  assert.equal(internal.route.fromToken, "route-token");
  assert.match(internal.route.commParam, /mpkey/);
  const cancel = await cancelPromise;
  assert.equal(cancel.id, incoming.id);
  assert.equal(cancel.from, caller);
  assert.equal(getClientInternal(client).getIncoming(incoming.id), undefined);
  await client.close();
});

test("友だち・チャット取得とテキスト送信", async () => {
  const friend = "u" + "c".repeat(32);
  const group = "c" + "d".repeat(32);
  const fetch = mockFetch(baseHandler({
    getAllContactIds: () => ({
      schema: GetAllContactIdsResult,
      value: { success: [friend] },
    }),
    getContactsV3: () => ({
      schema: GetContactsV3Result,
      value: {
        success: {
          responses: [
            {
              targetUserMid: friend,
              userType: 1,
              targetProfileDetail: {
                profileName: "友だち",
                picturePath: "/path/to/pic",
                statusMessage: { content: "こんにちは" },
              },
            },
          ],
        },
      },
    }),
    getAllChatMids: () => ({
      schema: GetAllChatMidsResult,
      value: { success: { memberChatMids: [group] } },
    }),
    getChats: () => ({
      schema: GetChatsResult,
      value: {
        success: {
          chats: [
            {
              type: 0,
              chatMid: group,
              chatName: "グループ",
              extra: { groupExtra: { memberMids: { [friend]: 1n } } },
            },
          ],
        },
      },
    }),
    sendMessage: () => ({
      schema: SendMessageResult,
      value: { success: { id: "msg-1", createdTime: 1700000000000n } },
    }),
  }));
  const client = createClient({ fetch, storage: createMemoryStorage(), syncPollMs: 5 });
  await client.loginWithAuthToken("access-1");
  const friends = await client.getFriends();
  assert.equal(friends[0].displayName, "友だち");
  assert.equal(friends[0].statusMessage, "こんにちは");
  const chats = await client.getChats();
  assert.equal(chats[0].kind, "group");
  assert.deepEqual(chats[0].memberMids, [friend]);
  const sent = await client.sendText(friend, "やあ");
  assert.equal(sent.id, "msg-1");
  await assert.rejects(client.sendText(friend, "  "), (e) => e.code === "INVALID_ARGUMENT");
  await client.close();
});

test("restoreSessionは保存が無ければfalse、認証失敗では保存を消す", async () => {
  const storage = createMemoryStorage();
  const client1 = createClient({ fetch: mockFetch(baseHandler()), storage, sync: false });
  assert.equal(await client1.restoreSession(), false);
  await client1.close();

  await storage.set("taniline:session", JSON.stringify({
    accessToken: "dead",
    device: "android-secondary",
  }));
  const fetch = mockFetch(baseHandler({
    getProfile: () => ({
      schema: GetProfileResult,
      value: { e: { code: 1, reason: "auth failed" } },
    }),
  }));
  const client2 = createClient({ fetch, storage, sync: false });
  assert.equal(await client2.restoreSession(), false);
  assert.equal(await storage.get("taniline:session"), null);
  await client2.close();
});

test("発信は通話モジュールへ委譲され、route取得失敗がreadyへ伝わる", async () => {
  const { AcquireCallRouteResult } = await import("../src/line/schemas.mjs");
  const client = createClient({
    fetch: mockFetch(baseHandler({
      acquireCallRoute: () => ({
        schema: AcquireCallRouteResult,
        value: { e: { code: 37, reason: "not allowed" } },
      }),
    })),
    storage: createMemoryStorage(),
    sync: false,
  });
  await client.loginWithAuthToken("access-1");
  const session = client.call("u" + "e".repeat(32), {
    audioMode: "opus",
    audioSource: { packets: async function* () {} },
    audioSink: { write() {} },
    stability: { retry: { maxAttempts: 1 } },
  });
  await assert.rejects(session.ready, (e) => e.code === "CALL_REJECTED");
  const ended = await session.ended;
  assert.equal(ended.by, "error");
  await client.close();
});

test("TalkExceptionスキーマの往復", async () => {
  const schema = resultSchema({ name: "success", type: "string" }, TalkExceptionSchema);
  const bytes = encodeMessage({
    name: "x", type: "reply", seqId: 0, schema,
    value: { e: { code: 119, reason: "refresh", parameterMap: { a: "b" } } },
  });
  const decoded = decodeMessage(bytes, schema);
  assert.equal(decoded.value.e.code, 119);
  assert.equal(decoded.value.e.parameterMap.a, "b");
});

function sha256Bytes(...parts) {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part);
  return new Uint8Array(hash.digest());
}

function fold16(bytes) {
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = bytes[i] ^ bytes[i + 16];
  return out;
}

function rsaKeyOk() {
  const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" });
  const toHex = (b64url) => Buffer.from(b64url, "base64url").toString("hex");
  return {
    schema: GetRsaKeyInfoResult,
    value: {
      success: {
        keynm: "key-1",
        nvalue: toHex(jwk.n),
        evalue: toHex(jwk.e),
        sessionKey: "session-key",
      },
    },
  };
}

test("X25519純JS実装が既知ベクトルと一致する", () => {
  const alicePrivate = Buffer.from("77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a", "hex");
  const base = new Uint8Array(32);
  base[0] = 9;
  const alicePublic = x25519Pure(new Uint8Array(alicePrivate), base);
  assert.equal(
    Buffer.from(alicePublic).toString("hex"),
    "8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a",
  );
});

test("QR表示コールバックの例外はAmeCallErrorとして投げられる", async () => {
  const fetch = mockFetch(baseHandler({
    createSession: () => ({
      schema: QrCreateSessionResult,
      value: { success: { authSessionId: "session-1" } },
    }),
    createQrCodeForSecure: (call) => {
      const decoded = decodeMessage(new Uint8Array(call.body), QrSessionArgs);
      assert.equal(decoded.value.request.authSessionId, "session-1");
      return {
        schema: QrCreateCodeResult,
        value: {
          success: {
            callbackUrl: "https://example.invalid/qr",
            longPollingMaxCount: 3,
            longPollingIntervalSec: 1,
            nonce: new Uint8Array(32).fill(7),
          },
        },
      };
    },
  }));
  const client = createClient({ fetch, storage: createMemoryStorage(), syncPollMs: 5 });
  await assert.rejects(
    client.loginWithQR({
      onQr() {
        throw new RangeError("qr render failed");
      },
    }),
    (error) => error.name === "AmeCallError" && /QR表示/.test(error.message),
  );
  await client.close();
});

test("パスワード認証コード手順（LF1・confirmE2EELogin）をモックで通す", async () => {
  const primaryPrivate = new Uint8Array(32).fill(9);
  primaryPrivate[0] &= 248;
  primaryPrivate[31] = (primaryPrivate[31] & 127) | 64;
  const base = new Uint8Array(32);
  base[0] = 9;
  const primaryPublic = x25519Pure(primaryPrivate, base);
  const keyChain = new TextEncoder().encode("key-chain-plain-bytes");
  const calls = [];
  let loginCount = 0;
  let confirmArgs = null;
  const fetch = mockFetch(baseHandler({
    getRSAKeyInfo: () => rsaKeyOk(),
    loginV2: (call) => {
      loginCount++;
      const decoded = decodeMessage(new Uint8Array(call.body), LoginArgs);
      if (loginCount === 1) {
        assert.equal(decoded.value.request.type, 2);
        assert.equal(decoded.value.request.e2eeVersion, 1);
        const pinBytes = new TextEncoder().encode("654321");
        const decipher = createDecipheriv(
          "aes-128-cbc",
          fold16(sha256Bytes(pinBytes)),
          fold16(sha256Bytes(pinBytes, new TextEncoder().encode("IV"))),
        );
        const clientPublic = new Uint8Array(Buffer.concat([
          decipher.update(decoded.value.request.secret),
          decipher.final(),
        ]));
        assert.equal(clientPublic.length, 32);
        const shared = x25519Pure(primaryPrivate, clientPublic);
        const salt = new Uint8Array(8).fill(3);
        const key = sha256Bytes(shared, salt, new TextEncoder().encode("Key"));
        const iv = fold16(sha256Bytes(shared, salt, new TextEncoder().encode("IV")));
        const cipher = createCipheriv("aes-256-cbc", key, iv);
        const ciphertext = new Uint8Array(Buffer.concat([cipher.update(keyChain), cipher.final()]));
        const macCipher = createCipheriv("aes-256-ecb", key, null);
        macCipher.setAutoPadding(false);
        const mac = new Uint8Array(Buffer.concat([
          macCipher.update(fold16(sha256Bytes(ciphertext))),
          macCipher.final(),
        ]));
        const encrypted = Buffer.concat([salt, ciphertext, mac]).toString("base64");
        globalThis.__tanilineTestMetadata = {
          metadata: {
            publicKey: Buffer.from(primaryPublic).toString("base64"),
            encryptedKeyChain: encrypted,
          },
        };
        return {
          schema: LoginResultMessageSchema,
          value: { success: { type: 3, verifier: "verifier-1" } },
        };
      }
      assert.equal(decoded.value.request.type, 1);
      assert.equal(decoded.value.request.verifier, "verifier-2");
      return {
        schema: LoginResultMessageSchema,
        value: {
          success: {
            type: 1,
            authToken: "access-final",
            certificate: "cert-final",
            mid: "u" + "a".repeat(32),
          },
        },
      };
    },
    LF1: (call) => {
      assert.equal(call.headers["x-line-session-id"], "verifier-1");
      return {
        httpStatus: 200,
        body: JSON.stringify(globalThis.__tanilineTestMetadata),
      };
    },
    confirmE2EELogin: (call) => {
      confirmArgs = decodeMessage(new Uint8Array(call.body), ConfirmE2eeLoginArgs).value;
      return {
        schema: resultSchema({ name: "success", type: "string" }),
        value: { success: "verifier-2" },
      };
    },
  }), calls);
  const storage = createMemoryStorage();
  const transport = new LineTransport({ fetch });
  let seenPin = null;
  const result = await passwordLogin(transport, storage, {
    email: "user@example.invalid",
    password: "secret-password",
    pincode: "654321",
    onPin(pin) {
      seenPin = pin;
    },
  });
  assert.equal(seenPin, "654321");
  assert.equal(result.accessToken, "access-final");
  assert.equal(result.mid, "u" + "a".repeat(32));
  assert.equal(confirmArgs.verifier, "verifier-1");
  assert.deepEqual(
    new Uint8Array(confirmArgs.deviceSecret),
    sha256Bytes(keyChain),
  );
  assert.deepEqual(
    calls.map((c) => c.method).filter((m) => m !== "sync" && m !== "getLastOpRevision" && m !== "getProfile"),
    ["getRSAKeyInfo", "loginV2", "LF1", "confirmE2EELogin", "loginV2"],
  );
  assert.equal(
    Buffer.from(await storage.get("taniline:e2eeKeys:keyChain"), "base64").toString(),
    "key-chain-plain-bytes",
  );
  delete globalThis.__tanilineTestMetadata;
});

test("E2EE拒否時は通常ログインの認証コード手順へ切り替える", async () => {
  let loginCount = 0;
  const fetch = mockFetch(baseHandler({
    getRSAKeyInfo: () => rsaKeyOk(),
    loginV2: (call) => {
      loginCount++;
      const decoded = decodeMessage(new Uint8Array(call.body), LoginArgs);
      if (loginCount === 1) {
        assert.equal(decoded.value.request.type, 2);
        return {
          schema: LoginResultMessageSchema,
          value: { e: { code: 89, reason: "e2ee not allowed" } },
        };
      }
      if (loginCount === 2) {
        assert.equal(decoded.value.request.type, 0);
        return {
          schema: LoginResultMessageSchema,
          value: { success: { type: 3, verifier: "verifier-1", pinCode: "112233" } },
        };
      }
      assert.equal(decoded.value.request.type, 1);
      assert.equal(decoded.value.request.verifier, "verifier-9");
      return {
        schema: LoginResultMessageSchema,
        value: {
          success: { type: 1, authToken: "access-final", mid: "u" + "a".repeat(32) },
        },
      };
    },
    LF1: () => ({
      httpStatus: 200,
      body: JSON.stringify({ result: { verifier: "verifier-9" } }),
    }),
  }));
  const client = createClient({ fetch, storage: createMemoryStorage(), syncPollMs: 5 });
  let seenPin = null;
  const result = await client.loginWithPassword({
    email: "user@example.invalid",
    password: "secret-password",
    onPin(pin) {
      seenPin = pin;
    },
  });
  assert.equal(seenPin, "112233");
  assert.equal(result.mid, "u" + "a".repeat(32));
  await client.close();
});

test("HTTPエラーはステータスと応答要点を含み、長い秘密らしい文字列を伏せる", async () => {
  const transport = new LineTransport({
    fetch: mockFetch(() => ({
      httpStatus: 400,
      body: `bad route ${"a".repeat(64)} end`,
    })),
  });
  await assert.rejects(
    transport.rpc({
      path: "/api/v3/TalkService.do", method: "getRSAKeyInfo",
      argsSchema: { 2: { name: "provider", type: "i32" } }, args: { provider: 1 },
      resultSchema: GetRsaKeyInfoResult, auth: false,
    }),
    (error) => error.httpStatus === 400
      && error.message.includes("HTTP 400")
      && error.message.includes("bad route")
      && error.message.includes("[redacted]")
      && !error.message.includes("a".repeat(64)),
  );
});

test("QR待機は即時例外でも間隔を空けて再発行し、最後のエラーを残す", async () => {
  const calls = [];
  let qrCount = 0;
  const transport = {
    endpoint: "legy.line-apps.com",
    deviceProfile: { systemName: "Android" },
    async rpc(options) {
      calls.push(options);
      if (options.method === "createSession") return { authSessionId: "session-x" };
      if (options.method === "createQrCodeForSecure") {
        return {
          callbackUrl: "https://example.invalid/qr",
          longPollingMaxCount: 2,
          longPollingIntervalSec: 1,
          nonce: new Uint8Array(32),
        };
      }
      if (options.method === "checkQrCodeVerified") {
        const error = new Error("checkQrCodeVerified がHTTP 400で失敗しました (body=no route)");
        error.code = "NETWORK";
        error.httpStatus = 400;
        throw error;
      }
      throw new Error(`unexpected ${options.method}`);
    },
  };
  const startedAt = Date.now();
  await assert.rejects(
    qrLogin(transport, createMemoryStorage(), {
      onQr() { qrCount++; },
      qrWaitMs: 2000,
      qrPollIntervalMs: 20,
    }),
    (error) => error.message.includes("有効期限")
      && error.message.includes("HTTP 400")
      && error.httpStatus === 400,
  );
  assert.equal(qrCount, 5);
  assert.ok(Date.now() - startedAt >= 400);
  const polls = calls.filter((call) => call.method === "checkQrCodeVerified");
  assert.equal(polls.length, 25);
  assert.ok(polls.every((call) => call.endpoint === "legy-jp.line-apps.com"));
  assert.ok(polls.every((call) => call.longPollMs <= 150000));
});

test("QR待機は空成功とPIN未発行100では期限切れにせず継続する", async () => {
  let pinCalls = 0;
  const transport = {
    endpoint: "legy.line-apps.com",
    deviceProfile: { systemName: "Android" },
    async rpc(options) {
      if (options.method === "createSession") return { authSessionId: "session-y" };
      if (options.method === "createQrCodeForSecure") {
        return {
          callbackUrl: "https://example.invalid/qr",
          longPollingMaxCount: 3,
          longPollingIntervalSec: 1,
          nonce: new Uint8Array(32).fill(3),
        };
      }
      if (options.method === "checkQrCodeVerified") return null;
      if (options.method === "verifyCertificate") {
        const error = new Error("no certificate");
        error.code = "PROTOCOL";
        error.serverCode = 100;
        throw error;
      }
      if (options.method === "createPinCode") {
        pinCalls++;
        if (pinCalls < 3) {
          const error = new Error("not scanned");
          error.code = "E2EE";
          error.serverCode = 100;
          throw error;
        }
        return { pinCode: "654321" };
      }
      if (options.method === "checkPinCodeVerified") return null;
      if (options.method === "qrCodeLoginV2ForSecure") {
        return { accessTokenV2: "access-qr", mid: "u" + "c".repeat(32) };
      }
      throw new Error(`unexpected ${options.method}`);
    },
  };
  let seenPin = null;
  const result = await qrLogin(transport, createMemoryStorage(), {
    onQr() {},
    onPin(pin) { seenPin = pin; },
    qrWaitMs: 5000,
    qrPollIntervalMs: 10,
  });
  assert.equal(result.accessToken, "access-qr");
  assert.equal(seenPin, "654321");
  assert.equal(pinCalls, 3);
});

test("RSA鍵取得は400の経路から別ヘッダ経路へ切り替える", async () => {
  const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" });
  const toHex = (b64url) => Buffer.from(b64url, "base64url").toString("hex");
  const calls = [];
  let rsaCalls = 0;
  const fetch = mockFetch(baseHandler({
    getRSAKeyInfo: () => {
      rsaCalls++;
      if (rsaCalls === 1) return { httpStatus: 400, body: "bad application" };
      return {
        schema: GetRsaKeyInfoResult,
        value: {
          success: {
            keynm: "key-2",
            nvalue: toHex(jwk.n),
            evalue: toHex(jwk.e),
            sessionKey: "session-key",
          },
        },
      };
    },
    loginV2: () => ({
      schema: LoginResultMessageSchema,
      value: { success: { authToken: "access-2", type: 1, mid: "u" + "d".repeat(32) } },
    }),
  }), calls);
  const transport = new LineTransport({ fetch });
  const result = await passwordLogin(transport, createMemoryStorage(), {
    email: "user@example.invalid",
    password: "secret-password",
  });
  assert.equal(result.accessToken, "access-2");
  assert.equal(rsaCalls, 2);
  const rsaRequests = calls.filter((call) => call.method === "getRSAKeyInfo");
  assert.ok(rsaRequests[0].url.startsWith("https://legy-jp.line-apps.com/"));
  assert.match(rsaRequests[1].headers["x-line-application"], /^DESKTOPMAC\t/);
});
