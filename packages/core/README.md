# @taniline/core

TaniLine の共通機能です。Thrift Compact Protocol と、モック可能な QR ログイン API を提供します。

```js
import { QrLoginClient, createHttpsQrTransport } from "@taniline/core";

const client = new QrLoginClient(createHttpsQrTransport());
const session = await client.login({
  onQrUrl(url) { console.log("QR URL:", url); },
  onPinCode(pin) { console.log("スマートフォンに入力する PIN:", pin); },
});
console.log(session.mid, session.certificate);
// session.qrSecretKey は M3 の E2EE 鍵チェーン復号に使う一時鍵です。
```

QR ログイン仕様には未確認の点があります。ホスト、HTTP ヘッダー、Compact メッセージ枠の実サーバー適合性、端末バージョン文字列、QR URL の `secret` 表現、証明書による PIN 省略条件、nonce の値の同一性は実接続で未検証です。ホストとパス、ヘッダー生成は `QrLoginOptions` で差し替えられます。既定値は `spec/03-qr-login.md` の候補に基づきます。ログイン関数は実サーバー接続の単体テストを行わず、テストではモック transport を使います。

`qrSecretKey` とログイン結果のトークン・証明書は秘密情報として扱い、ログに出さないでください。鍵チェーンの復号は M3 で実装します。
