# TaniLine

LINEの音声通話を安定して扱うための、JavaScriptライブラリです。
Node.js 20以上とBunで使うことを想定し、実行時依存はゼロです。

> 現在は0.1.0の開発中です。プロトコル本体と通話制御は実装済みですが、
> 実アカウントでの通話確認が終わるまでは、安定版として扱わないでください。

## 目指す機能

- QR、パスワード、トークンによるログイン
- プロフィール、友だち、チャット一覧の取得
- テキストメッセージの送受信
- 1対1音声通話の発信、着信応答、拒否
- グループ音声通話への参加
- PCMフレーム方式とOpusパケット方式の両対応
- 適応型ジッターバッファ、欠落補完、ドリフト補正付き送信ペーシング
- 相手が鳴る前の失敗だけを対象にした自動再試行
- 通話統計（欠落率、ジッター、バッファ量、音声レベル）
- TypeScript型定義付き

## インストール

公開後は次の形を想定しています。

```sh
npm install taniline
```

開発中のソースから使う場合は、このフォルダをプロジェクトへ置き、
`package.json` の依存へ相対パスで指定してください。

## クイックスタート

### QRログインして発信する

PCM方式では、48kHzモノラルの音声フレームを渡します。
Opusへの変換器は、実行環境に合わせて注入してください。
AndroidアプリではAndroid標準のOpus変換を使います。

```js
import { createClient, createMemoryStorage } from "taniline";

const client = createClient({
  device: "android-secondary",
  storage: createMemoryStorage(),
  codec, // AudioCodecFactory
});

await client.loginWithQR({
  onQr(url) {
    console.log("QRログイン用URL:", url);
  },
  onPin(pin) {
    console.log("PIN:", pin);
  },
});

const friends = await client.getFriends();
const friend = friends[0];

const session = client.call(friend.mid, {
  audioMode: "pcm",
  audioSource, // 48kHz mono 20ms PCMフレームの供給元
  audioSink,   // 受信PCMフレームの出力先
});

session.on("state", (state) => console.log(state));
session.on("stats", (stats) => {
  console.log("欠落率", stats.lossRate, "ジッター", stats.jitterMs);
});

await session.ready;
// 通話中
await session.hangup();
await client.close();
```

### 着信に応答する

```js
client.on("call:incoming", async (event) => {
  const session = client.answerCall(event, {
    audioMode: "pcm",
    audioSource,
    audioSink,
  });
  await session.ready;
});

client.on("call:cancel", (event) => {
  console.log("着信取消", event.from);
});
```

### Opusパケットをそのまま扱う

すでにOpusへ変換済みの場合は、変換器なしで使えます。

```js
const session = client.call(friend.mid, {
  audioMode: "opus",
  audioSource: opusPacketSource,
  audioSink: opusPacketSink,
});
```

### エコーボット

着信へ応答し、相手の声をそのまま返すサンプルです。

```sh
node examples/echo-bot.mjs
```

他のサンプル:

```sh
node examples/incoming-log.mjs
node examples/call-wav.mjs <相手のMID> <WAVファイル>
```

`call-wav.mjs` はPCM方式のため、`AMECALL_CODEC_MODULE` に
Opus変換器モジュールを指定する必要があります。

## 安定化の仕組み

通話の安定性は、接続できたかどうかだけでは決まりません。
TaniLineでは次の点をライブラリ側で吸収します。

- **送信ペーシング**: 20ms間隔を単調時計で補正し、遅れが溜まっても
  一気にまとめて送らない。
- **ジッターバッファ**: 到着間隔の揺れを見て、再生遅延を60〜240msの範囲で調整する。
- **欠落補完**: パケットが欠けた区間を、直前の声の周期を使って補い、
  連続欠落では無音へなめらかに落とす。
- **再試行の線引き**: 接続先取得や初期接続など、相手が鳴る前の失敗だけ再試行する。
  鳴り始めた後は自動で掛け直さず、二重着信を避ける。
- **接続先の取り直し**: 再試行のたびに新しい接続先を取得する。
- **IPv4への切り替え**: IPv6で到達できない場合はIPv4へ落とす。
- **遅い出力先への対処**: 音声シンクが遅れた場合は古いフレームを捨て、
  遅延を積み上げない。
- **統計の可視化**: 欠落率、ジッター、バッファ量を1秒ごとに受け取れる。

調整項目は `docs/API.md` の「安定化オプション」を参照してください。

## 対応範囲

| 機能 | 状態 |
|---|---|
| 音声安定化部品（ジッターバッファ、ペーサ、欠落補完、統計） | 実装済み |
| Thrift Compact / Protobufコーデック | 実装済み |
| RTP / SRTP / RTCP | 実装済み |
| QRコード生成 | 実装済み |
| Opus CELTエンコーダ / デコーダ（自作） | 実装済み |
| QR / パスワード（認証コード対応） / トークンログイン | 実装済み、実アカウント未確認 |
| プロフィール、友だち、チャット一覧 | 実装済み、実アカウント未確認 |
| テキスト送受信 | 実装済み、実アカウント未確認 |
| 1対1音声通話の発信 | 実装済み、実アカウント未確認 |
| 1対1音声通話の着信応答・拒否 | 実装済み、実アカウント未確認 |
| グループ音声通話 | 実装済み、実アカウント未確認 |
| ビデオ通話 | 未対応 |
| スタンプ、画像、ファイル送信 | 未対応 |
| オープンチャット | 未対応 |

「実装済み」は、モック相手の自動テスト（146件）で検証済みという意味です。
LINE実サーバとの接続は、実アカウントでの確認が終わるまで未確認として扱います。
OpusはCELTモードのみ対応し、SILK / hybridは未対応です。
PCM方式では、変換器を指定しなければ自作CELT変換器を自動で使います。

## API

詳しい仕様は [`docs/API.md`](docs/API.md) を参照してください。
TypeScript型定義は [`types/index.d.ts`](types/index.d.ts) にあります。

低レベル部品はサブパスからも使えます。

```js
import { JitterBuffer, Pacer } from "taniline/audio";
import { encodeQr } from "taniline/qr";
```

## 注意

AmeCallはLINE公式のライブラリではありません。
非公式クライアントとして接続するため、LINEの仕様変更で動かなくなる可能性や、
アカウントへ制限がかかる可能性があります。
大切なアカウントで使う前に、検証用アカウントで確認してください。

トークンや鍵は、保存先アダプタを通じて利用者側で管理します。
パスワードは保存しません。トークン、パスワード、鍵をログへ出さないでください。

## ライセンス

MIT License。著作権表示は黑蘿 アメジストです。
