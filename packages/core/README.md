# @taniline/core

TaniLine の共通機能です。Thrift Compact Protocol、QR ログイン、および
M2 の平文 TalkService API を提供します。TalkService は未公式の実装です。
実サーバーへの接続は検証しておらず、テストではモック transport のみを使います。

```js
import { TalkClient, createHttpsTalkTransport } from "@taniline/core";

const talk = new TalkClient(createHttpsTalkTransport(), {
  accessToken: process.env.LINE_ACCESS_TOKEN,
});
const profile = await talk.getProfile();
const chats = await talk.getChats(["chat-mid"]);
const sent = await talk.sendMessage("chat-mid", "こんにちは");
console.log(profile.displayName, chats.length, sent.id);

for await (const operation of talk.poll(0n)) {
  if (operation.message?.text) console.log(operation.message.text);
}
```

`TalkClient` は `(path, body, headers) => Promise<Uint8Array>` の transport を
受け取ります。通信先を制御したテストでは独自の mock transport を注入してください。
`createHttpsTalkTransport` は利用者が明示的に使う場合の fetch transport です。

TalkService のホスト、HTTP ヘッダー、メソッドとパスの対応、`sync` の
ロングポーリング利用、`syncReason` の値、`seq` 採番規則、TalkException の
code 定義は未確認です。既定候補は `spec/04-talk-service.md` および QR 仕様に
合わせています。ホスト、`/S4`・`/P5`、ヘッダー、同期先、採番初期値は
`TalkClientOptions` で差し替えられます。`sendMessage` の `reqSeq` も呼び出し単位で
指定できます。仕様の ContentType 一覧には TEXT がありません。テキスト送信の
`contentType` は未確認のため、候補の `ContentType.NONE` (0) を既定値にしています。
OpType は仕様書に列挙された値だけを定義し、他の値は number として保持します。

```js
const talk = new TalkClient(mockOrCustomTransport, {
  host: "https://example.invalid",
  normalPath: "/S4",
  longPollPath: "/P5",
  syncPath: "longPolling",
  reqSeq: 1,
  headerBuilder: ({ path, accessToken }) => ({
    "Content-Type": "application/x-thrift; protocol=TCOMPACT",
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    "X-TaniLine-Path-Kind": path,
  }),
});
```

ログイン結果のトークン・証明書は秘密情報として扱い、ログに出さないでください。
