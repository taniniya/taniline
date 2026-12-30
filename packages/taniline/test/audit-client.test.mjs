// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { decodeMessage, encodeMessage } from "../src/codec/thrift-compact.mjs";
import { createClient, getClientInternal } from "../src/line/client.mjs";
import { AmeCallError } from "../src/line/errors.mjs";
import { Emitter } from "../src/line/events.mjs";
import {
  AcquireCallRouteResult,
  GetAllChatMidsResult,
  GetAllContactIdsResult,
  GetChatsResult,
  GetContactsV3Result,
  GetLastOpRevisionResult,
  GetProfileResult,
  SendMessageResult,
  SyncResult,
} from "../src/line/schemas.mjs";
import { createMemoryStorage } from "../src/line/storage.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const ME = "u" + "a".repeat(32);
const CALLER = "u" + "b".repeat(32);
const FRIEND = "u" + "c".repeat(32);
const GROUP = "c" + "d".repeat(32);

function mockFetch(handler, calls = []) {
  return async (url, init) => {
    const request = decodeMessage(new Uint8Array(init.body));
    const call = { url, headers: init.headers, method: request.name, seqId: request.seqId };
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
  value: { success: { mid: ME, displayName: "自分" } },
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

function makeClient(overrides = {}, options = {}) {
  return createClient({
    fetch: mockFetch(baseHandler(overrides)),
    storage: createMemoryStorage(),
    sync: false,
    ...options,
  });
}

function validAudio() {
  return {
    audioMode: "opus",
    audioSource: { packets: async function* () {} },
    audioSink: { write() {} },
  };
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nextEvent(client, event, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting ${event}`)), timeoutMs);
    timer.unref?.();
    client.once(event, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

function isAme(code) {
  return (error) => error instanceof AmeCallError && error.code === code;
}

function incomingOp(revision, callId = "call-1", param3Extra = {}) {
  return {
    revision,
    createdTime: BigInt(Date.now()),
    type: 50,
    param1: "notification-1",
    param2: CALLER,
    param3: JSON.stringify({
      k: "CA",
      n: "route-token",
      vs: callId,
      h: "192.0.2.1",
      p: "12345",
      vc: "{}",
      ...param3Extra,
    }),
  };
}

function syncWith(operations, hasMoreOps = false) {
  return {
    schema: SyncResult,
    value: { success: { operationResponse: { operations, hasMoreOps } } },
  };
}

test("Emitterは不正なeventとhandlerをAmeCallErrorで拒否する", () => {
  const emitter = new Emitter();
  assert.throws(() => emitter.on("", () => {}), isAme("INVALID_ARGUMENT"));
  assert.throws(() => emitter.on("x", null), isAme("INVALID_ARGUMENT"));
  assert.throws(() => emitter.once("x", "handler"), isAme("INVALID_ARGUMENT"));
  assert.throws(() => emitter.off("x", undefined), isAme("INVALID_ARGUMENT"));
  assert.throws(() => new Emitter("handler"), isAme("INVALID_ARGUMENT"));
});

test("Emitterは重複handlerとonceとoffを1件ずつ扱う", () => {
  const emitter = new Emitter();
  let count = 0;
  const handler = () => {
    count++;
  };
  emitter.on("x", handler);
  emitter.on("x", handler);
  emitter.emit("x");
  assert.equal(count, 2);
  emitter.off("x", handler);
  emitter.emit("x");
  assert.equal(count, 3);
  emitter.once("y", handler);
  emitter.once("y", handler);
  emitter.off("y", handler);
  emitter.emit("y");
  emitter.emit("y");
  assert.equal(count, 4);
  emitter.removeAllListeners("x");
  assert.equal(emitter.listenerCount("x"), 0);
  emitter.emit("x");
  assert.equal(count, 4);
});

test("Emitterは同期例外と非同期rejectionをerrorへ渡し他のhandlerを止めない", async () => {
  const emitter = new Emitter();
  const errors = [];
  let reached = 0;
  emitter.on("error", (error) => {
    errors.push(error);
    throw new Error("error handler failure");
  });
  emitter.on("error", () => {
    reached++;
  });
  emitter.on("x", () => {
    throw "plain failure";
  });
  emitter.on("x", async () => {
    throw new Error("async failure");
  });
  emitter.on("x", () => ({
    then(resolve, reject) {
      reject(new Error("thenable failure"));
    },
  }));
  emitter.on("x", () => {
    reached++;
  });
  emitter.emit("x");
  await delay(10);
  assert.equal(reached, 4);
  assert.equal(errors.length, 3);
  assert.ok(errors.every((error) => error instanceof AmeCallError));
});

test("createClientは不正な設定を素の例外で漏らさない", () => {
  const invalidOptions = [
    null,
    [],
    { device: "__proto__" },
    { device: "constructor" },
    { storage: {} },
    { endpoint: 123 },
    { version: 123 },
    { fetch: "fetch" },
    { sync: "yes" },
    { timeoutMs: Number.NaN },
    { syncPollMs: -1 },
    { syncLongPollMs: Infinity },
    { stability: { answerTimeoutMs: -1 } },
    { stability: { retry: { maxAttempts: 0 } } },
    { codec: {} },
    { logger: "logger" },
  ];
  for (const options of invalidOptions) {
    assert.throws(() => createClient(options), isAme("INVALID_ARGUMENT"));
  }
});

test("ログイン引数の検証失敗では状態が進まない", async () => {
  const client = makeClient();
  await assert.rejects(client.loginWithQR(), isAme("INVALID_ARGUMENT"));
  await assert.rejects(client.loginWithQR({ onQr: "x" }), isAme("INVALID_ARGUMENT"));
  await assert.rejects(client.loginWithPassword({ email: "a@example.invalid" }), isAme("INVALID_ARGUMENT"));
  await assert.rejects(client.loginWithPassword(null), isAme("INVALID_ARGUMENT"));
  await assert.rejects(client.loginWithAuthToken("{bad json"), isAme("INVALID_ARGUMENT"));
  await assert.rejects(client.loginWithAuthToken("   "), isAme("INVALID_ARGUMENT"));
  await assert.rejects(client.loginWithAuthToken(123), isAme("INVALID_ARGUMENT"));
  await assert.rejects(client.loginWithAuthToken([]), isAme("INVALID_ARGUMENT"));
  await assert.rejects(client.loginWithAuthToken("token", null), isAme("INVALID_ARGUMENT"));
  assert.equal(client.state, "created");
  await client.close();
});

test("loginWithPasswordはpincodeをpasswordLoginへ渡す", () => {
  const source = readFileSync(join(ROOT, "src/line/client.mjs"), "utf8");
  assert.match(source, /pincode:\s*opts\.pincode/);
});

test("二重ログインを拒否しrestoreSessionはログイン済みならtrueを返す", async () => {
  let releaseProfile;
  const gate = new Promise((resolve) => {
    releaseProfile = resolve;
  });
  const client = makeClient({
    getProfile: async () => {
      await gate;
      return profileOk;
    },
  });
  const login = client.loginWithAuthToken("access-1");
  await delay(10);
  await assert.rejects(client.loginWithQR({ onQr() {} }), isAme("CALL_STATE"));
  await assert.rejects(client.restoreSession(), isAme("CALL_STATE"));
  releaseProfile();
  await login;
  await assert.rejects(client.loginWithAuthToken("access-2"), isAme("CALL_STATE"));
  assert.equal(await client.restoreSession(), true);
  assert.equal(client.state, "ready");
  await client.close();
  await assert.rejects(client.restoreSession(), isAme("CALL_STATE"));
});

test("close中のログイン完了でreadyへ戻らない", async () => {
  let releaseProfile;
  const gate = new Promise((resolve) => {
    releaseProfile = resolve;
  });
  const client = makeClient({
    getProfile: async () => {
      await gate;
      return profileOk;
    },
  });
  let readyCount = 0;
  client.on("ready", () => {
    readyCount++;
  });
  const login = client.loginWithAuthToken("access-1");
  const loginAssertion = assert.rejects(login, isAme("ABORTED"));
  await delay(10);
  await client.close();
  releaseProfile();
  await loginAssertion;
  assert.equal(client.state, "closed");
  assert.equal(readyCount, 0);
  assert.equal(client.mid, null);
});

test("壊れた保存セッションはrestoreSessionで消えてfalseになる", async () => {
  for (const raw of ["{bad", "null", "[]", JSON.stringify({ refreshToken: "x" })]) {
    const storage = createMemoryStorage();
    await storage.set("taniline:session", raw);
    const client = makeClient({}, { storage });
    assert.equal(await client.restoreSession(), false);
    assert.equal(await storage.get("taniline:session"), null);
    assert.equal(client.state, "created");
    await client.close();
  }
});

test("循環参照を含むトークンオブジェクトでも保存で落ちない", async () => {
  const storage = createMemoryStorage();
  const client = makeClient({}, { storage });
  const token = { accessToken: "access-1", extra: {} };
  token.extra.self = token;
  await client.loginWithAuthToken(token);
  const saved = JSON.parse(await storage.get("taniline:session"));
  assert.equal(saved.accessToken, "access-1");
  assert.equal(saved.extra, undefined);
  await client.close();
});

test("例外を投げるloggerでログインが失敗しない", async () => {
  const client = makeClient({}, {
    logger: {
      warn() {
        throw new Error("logger failure");
      },
      error: "not a function",
    },
  });
  const result = await client.loginWithAuthToken({
    accessToken: "access-1",
    mid: "u" + "f".repeat(32),
  });
  assert.equal(result.mid, ME);
  await client.close();
});

test("保存失敗時はAmeCallErrorになりセッションが巻き戻る", async () => {
  const inner = createMemoryStorage();
  const storage = {
    get: (key) => inner.get(key),
    async set(key, value) {
      if (key === "taniline:session") throw new Error("disk failure");
      return inner.set(key, value);
    },
    delete: (key) => inner.delete(key),
  };
  const client = makeClient({}, { storage });
  await assert.rejects(client.loginWithAuthToken("access-1"), (error) => error instanceof AmeCallError);
  assert.equal(client.state, "failed");
  assert.equal(client.mid, null);
  await client.close();
});

test("プロフィール形式が不正ならPROTOCOLで失敗する", async () => {
  const client = makeClient({
    getProfile: () => ({ schema: GetProfileResult, value: { success: {} } }),
  });
  await assert.rejects(client.loginWithAuthToken("access-1"), isAme("PROTOCOL"));
  assert.equal(client.state, "failed");
  assert.equal(client.mid, null);
  await client.close();
});

test("ログイン前とclose後の操作はAmeCallErrorになる", async () => {
  const client = makeClient();
  await assert.rejects(client.getProfile(), isAme("AUTH"));
  await assert.rejects(client.getFriends(), isAme("AUTH"));
  await assert.rejects(client.sendText(FRIEND, "やあ"), isAme("AUTH"));
  assert.throws(() => client.call(FRIEND, validAudio()), isAme("AUTH"));
  assert.throws(() => client.answerCall({ id: "x" }, validAudio()), isAme("AUTH"));
  await client.loginWithAuthToken("access-1");
  await client.close();
  await client.close();
  await assert.rejects(client.getProfile(), isAme("CALL_STATE"));
  await assert.rejects(client.rejectCall({ id: "x" }), isAme("CALL_STATE"));
  assert.throws(() => client.call(FRIEND, validAudio()), isAme("CALL_STATE"));
  assert.throws(() => client.answerCall({ id: "x" }, validAudio()), isAme("CALL_STATE"));
  await assert.rejects(client.loginWithAuthToken("access-1"), isAme("CALL_STATE"));
});

test("logoutはmidと保存を消し、削除失敗でもclosedになる", async () => {
  const inner = createMemoryStorage();
  let failDelete = false;
  const storage = {
    get: (key) => inner.get(key),
    set: (key, value) => inner.set(key, value),
    async delete(key) {
      if (failDelete) throw new Error("delete failure");
      return inner.delete(key);
    },
  };
  const client = makeClient({}, { storage });
  await client.loginWithAuthToken("access-1");
  await assert.rejects(client.logout(null), isAme("INVALID_ARGUMENT"));
  assert.equal(client.state, "ready");
  failDelete = true;
  await assert.rejects(client.logout(), (error) => error instanceof AmeCallError);
  assert.equal(client.state, "closed");
  assert.equal(client.mid, null);
});

test("友だちとチャットの壊れた要素を除きキャッシュを複製して返す", async () => {
  const client = makeClient({
    getAllContactIds: () => ({
      schema: GetAllContactIdsResult,
      value: { success: [FRIEND, FRIEND] },
    }),
    getContactsV3: () => ({
      schema: GetContactsV3Result,
      value: {
        success: {
          responses: [
            {},
            {
              targetUserMid: FRIEND,
              targetProfileDetail: {
                profileName: "友だち",
                statusMessage: { content: "こんにちは" },
              },
            },
          ],
        },
      },
    }),
    getAllChatMids: () => ({
      schema: GetAllChatMidsResult,
      value: { success: { memberChatMids: [GROUP, GROUP] } },
    }),
    getChats: () => ({
      schema: GetChatsResult,
      value: {
        success: {
          chats: [
            {},
            {
              type: 0,
              chatMid: GROUP,
              chatName: "グループ",
              extra: { groupExtra: { memberMids: { [FRIEND]: 1n } } },
            },
          ],
        },
      },
    }),
  });
  await client.loginWithAuthToken("access-1");
  const friends = await client.getFriends();
  assert.equal(friends.length, 1);
  friends[0].displayName = "書き換え";
  assert.equal((await client.getFriends())[0].displayName, "友だち");
  const chats = await client.getChats();
  assert.equal(chats.length, 1);
  chats[0].memberMids.push(ME);
  assert.deepEqual((await client.getChats())[0].memberMids, [FRIEND]);
  await assert.rejects(client.getFriends(null), isAme("INVALID_ARGUMENT"));
  await assert.rejects(client.getChats({ refresh: "yes" }), isAme("INVALID_ARGUMENT"));
  await client.close();
});

test("sendTextは不正な引数をAmeCallErrorで拒否する", async () => {
  const client = makeClient({
    sendMessage: () => ({
      schema: SendMessageResult,
      value: { success: { id: "msg-1", createdTime: 1700000000000n } },
    }),
  });
  await client.loginWithAuthToken("access-1");
  await assert.rejects(client.sendText(123, "やあ"), isAme("INVALID_ARGUMENT"));
  await assert.rejects(client.sendText(FRIEND, 123), isAme("INVALID_ARGUMENT"));
  await assert.rejects(client.sendText(FRIEND, "やあ", null), isAme("INVALID_ARGUMENT"));
  await assert.rejects(client.sendText(FRIEND, "やあ", { signal: {} }), isAme("INVALID_ARGUMENT"));
  const sent = await client.sendText(FRIEND, "やあ");
  assert.equal(sent.id, "msg-1");
  assert.equal(sent.sentAt, 1700000000000);
  await client.close();
});

test("syncは壊れたoperationと重複revisionで止まらない", async () => {
  let syncCount = 0;
  const messageOp = {
    revision: 11n,
    createdTime: 1700000000000n,
    type: 26,
    message: {
      id: "msg-1",
      from: FRIEND,
      to: ME,
      text: "やあ",
      contentType: 0,
      createdTime: 1700000000000n,
    },
  };
  const client = makeClient({
    sync: () => {
      syncCount++;
      if (syncCount === 1) return syncWith([{}, messageOp, messageOp], true);
      return emptySync;
    },
  }, { sync: true, syncPollMs: 5 });
  const messages = [];
  client.on("message", () => {
    throw new Error("handler failure");
  });
  client.on("message", (message) => messages.push(message));
  const errors = [];
  client.on("error", (error) => errors.push(error));
  await client.loginWithAuthToken("access-1");
  await delay(60);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].text, "やあ");
  assert.equal(errors.length, 1);
  assert.ok(errors[0] instanceof AmeCallError);
  await client.close();
});

test("syncのhasMoreOps空応答でbusy loopにならない", async () => {
  let syncCount = 0;
  const client = makeClient({
    sync: () => {
      syncCount++;
      return syncWith([], true);
    },
  }, { sync: true, syncPollMs: 10 });
  await client.loginWithAuthToken("access-1");
  await delay(90);
  await client.close();
  assert.ok(syncCount >= 2);
  assert.ok(syncCount <= 20, `syncCount=${syncCount}`);
});

test("syncのAUTH失敗でfailedになり再接続しないdisconnectが出る", async () => {
  const client = makeClient({
    sync: () => ({
      schema: SyncResult,
      value: { e: { code: 1, reason: "auth failed" } },
    }),
  }, { sync: true, syncPollMs: 5 });
  const disconnectPromise = nextEvent(client, "disconnect");
  const errorPromise = nextEvent(client, "error");
  await client.loginWithAuthToken("access-1");
  const disconnect = await disconnectPromise;
  const error = await errorPromise;
  assert.equal(disconnect.willReconnect, false);
  assert.equal(error.code, "AUTH");
  assert.equal(client.state, "failed");
  await client.close();
});

test("着信は重複排除され別callIdの取消で消えず拒否は一度だけ有効", async () => {
  let syncCount = 0;
  const client = makeClient({
    sync: () => {
      syncCount++;
      if (syncCount === 1) return syncWith([incomingOp(11n), incomingOp(12n)]);
      if (syncCount === 2) {
        return syncWith([{
          revision: 13n,
          type: 51,
          param1: "notification-1",
          param2: CALLER,
          param3: JSON.stringify({ vs: "another-call" }),
        }]);
      }
      return emptySync;
    },
  }, { sync: true, syncPollMs: 5 });
  const incomingEvents = [];
  client.on("call:incoming", (event) => incomingEvents.push(event));
  await client.loginWithAuthToken("access-1");
  await delay(60);
  assert.equal(incomingEvents.length, 1);
  const incoming = incomingEvents[0];
  assert.ok(getClientInternal(client).getIncoming(incoming.id));
  assert.throws(() => client.answerCall(incoming, {}), isAme("INVALID_ARGUMENT"));
  assert.ok(getClientInternal(client).getIncoming(incoming.id));
  assert.deepEqual(await client.rejectCall(incoming), { notified: false });
  await assert.rejects(client.rejectCall(incoming), isAme("CALL_STATE"));
  assert.throws(() => client.answerCall(incoming, validAudio()), isAme("CALL_STATE"));
  await assert.rejects(client.rejectCall(null), isAme("INVALID_ARGUMENT"));
  assert.throws(() => client.answerCall(null, validAudio()), isAme("INVALID_ARGUMENT"));
  await client.close();
});

test("着信タイムアウトでcall:cancelが出て応答はCALL_TIMEOUTになる", async () => {
  let syncCount = 0;
  const client = makeClient({
    sync: () => {
      syncCount++;
      return syncCount === 1 ? syncWith([incomingOp(11n)]) : emptySync;
    },
  }, {
    sync: true,
    syncPollMs: 5,
    stability: { answerTimeoutMs: 30 },
  });
  const incomingPromise = nextEvent(client, "call:incoming");
  const cancelPromise = nextEvent(client, "call:cancel");
  await client.loginWithAuthToken("access-1");
  const incoming = await incomingPromise;
  const cancel = await cancelPromise;
  assert.equal(cancel.id, incoming.id);
  assert.equal(cancel.reason, "timeout");
  assert.throws(() => client.answerCall(incoming, validAudio()), isAme("CALL_TIMEOUT"));
  await client.close();
});

test("closeで着信タイマーが消えてcancelが出ない", async () => {
  let syncCount = 0;
  const client = makeClient({
    sync: () => {
      syncCount++;
      return syncCount === 1 ? syncWith([incomingOp(11n)]) : emptySync;
    },
  }, {
    sync: true,
    syncPollMs: 5,
    stability: { answerTimeoutMs: 30 },
  });
  const incomingPromise = nextEvent(client, "call:incoming");
  let cancelCount = 0;
  client.on("call:cancel", () => {
    cancelCount++;
  });
  await client.loginWithAuthToken("access-1");
  await incomingPromise;
  await client.close();
  await delay(60);
  assert.equal(cancelCount, 0);
});

test("着信param3がnullや不正なportでも内部routeが壊れない", async () => {
  let syncCount = 0;
  const client = makeClient({
    sync: () => {
      syncCount++;
      if (syncCount === 1) {
        return syncWith([
          incomingOp(11n, "call-1", { p: "99999", h: 123 }),
          {
            revision: 12n,
            type: 50,
            param1: "notification-2",
            param2: CALLER,
            param3: "null",
          },
        ]);
      }
      return emptySync;
    },
  }, { sync: true, syncPollMs: 5 });
  const events = [];
  client.on("call:incoming", (event) => events.push(event));
  await client.loginWithAuthToken("access-1");
  await delay(60);
  assert.equal(events.length, 2);
  const internal = getClientInternal(client).getIncoming(events[0].id);
  assert.equal(internal.route.voipUdpPort, undefined);
  assert.equal(internal.route.voipAddress, undefined);
  await client.close();
});

test("通話引数の同期検証でactiveSessionを消費しない", async () => {
  const client = makeClient({
    acquireCallRoute: () => ({
      schema: AcquireCallRouteResult,
      value: { e: { code: 37, reason: "not allowed" } },
    }),
  });
  await client.loginWithAuthToken("access-1");
  assert.throws(() => client.call("", validAudio()), isAme("INVALID_ARGUMENT"));
  assert.throws(() => client.call(123, validAudio()), isAme("INVALID_ARGUMENT"));
  assert.throws(() => client.call(FRIEND), isAme("INVALID_ARGUMENT"));
  assert.throws(() => client.call(FRIEND, null), isAme("INVALID_ARGUMENT"));
  assert.throws(() => client.call(FRIEND, { ...validAudio(), audioMode: "video" }), isAme("INVALID_ARGUMENT"));
  assert.throws(() => client.call(FRIEND, { ...validAudio(), bitrate: Number.NaN }), isAme("INVALID_ARGUMENT"));
  assert.throws(() => client.call(FRIEND, { ...validAudio(), signal: {} }), isAme("INVALID_ARGUMENT"));
  assert.throws(() => client.call(ME, validAudio()), isAme("INVALID_ARGUMENT"));
  assert.throws(() => client.joinGroupCall("", validAudio()), isAme("INVALID_ARGUMENT"));
  const controller = new AbortController();
  controller.abort();
  assert.throws(
    () => client.call(FRIEND, { ...validAudio(), signal: controller.signal }),
    isAme("ABORTED"),
  );
  const session = client.call(FRIEND, {
    ...validAudio(),
    stability: { retry: { maxAttempts: 1 } },
  });
  const errors = [];
  session.on("error", (error) => errors.push(error));
  await assert.rejects(session.ready, isAme("CALL_REJECTED"));
  const ended = await session.ended;
  assert.equal(ended.by, "error");
  assert.equal(ended.error.code, "CALL_REJECTED");
  assert.equal(session.state, "failed");
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, "CALL_REJECTED");
  await client.close();
});

test("ready前のhangupでendedはlocalになりstateはfailedにならない", async () => {
  const client = makeClient({
    acquireCallRoute: () => ({
      schema: AcquireCallRouteResult,
      value: { e: { code: 37, reason: "not allowed" } },
    }),
  });
  await client.loginWithAuthToken("access-1");
  const session = client.call(FRIEND, {
    ...validAudio(),
    stability: { retry: { maxAttempts: 1 } },
  });
  const readyAssertion = assert.rejects(session.ready, isAme("ABORTED"));
  await session.hangup("local");
  await session.hangup("again");
  const ended = await session.ended;
  assert.equal(ended.by, "local");
  await readyAssertion;
  assert.equal(session.state, "ended");
  await client.close();
});

test("deviceId取得は同時実行で1本化される", async () => {
  const inner = createMemoryStorage();
  let getCount = 0;
  const storage = {
    async get(key) {
      if (key === "taniline:deviceId") {
        getCount++;
        await delay(10);
      }
      return inner.get(key);
    },
    set: (key, value) => inner.set(key, value),
    delete: (key) => inner.delete(key),
  };
  const client = makeClient({}, { storage });
  const internal = getClientInternal(client);
  const [a, b] = await Promise.all([internal.deviceId(), internal.deviceId()]);
  assert.equal(a, b);
  assert.equal(getCount, 1);
  await client.close();
});

test("examplesはtanilineをimportし認証情報の注意書きを含む", () => {
  for (const name of ["call-wav.mjs", "echo-bot.mjs", "incoming-log.mjs"]) {
    const source = readFileSync(join(ROOT, "examples", name), "utf8");
    assert.match(source, /from "taniline"/);
    assert.match(source, /never commit or log credentials/);
  }
  assert.equal(typeof createClient, "function");
});
