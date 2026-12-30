# TaniLine 公開API

この文書は、TaniLine 0.1系の公開APIと、実装担当が守る動作仕様を定義する。
LINEの通信仕様そのものは `../../spec/` の仕様書を正とし、ここでは利用者から見える形だけを決める。

## 1. 基本方針

- ESMのみ。Node.js 20以上とBunで動く形にする。
- 実行時依存はゼロ。HTTPは標準 `fetch`、UDPと暗号は実行環境の標準機能を使う。
- 公開APIは `createClient()` で作る `AmeCallClient` を中心にする。
- ログイン方法ごとに別関数を増やさず、クライアントのメソッドとして統一する。
  理由は、端末種別・保存先・通信関数・再接続設定をログイン前後で共有でき、
  トークン保存やイベント購読の順序を利用者が間違えにくいためである。
- 音声は「PCMフレーム」と「Opusパケット」の2方式を選べる。
- 内部プロトコルの生データは公開APIへ漏らさない。必要なIDと結果だけを返す。
- すべての非同期処理は、失敗時に `AmeCallError` へ寄せる。

## 2. エントリポイント

```js
import {
  createClient,
  createMemoryStorage,
  AmeCallError,
} from "taniline";
```

サブパスは低レベル部品用である。通常利用ではルートだけを使えばよい。

| import | 内容 |
|---|---|
| `taniline` | クライアント、通話セッション、エラー、保存先、主要型 |
| `taniline/audio` | ジッターバッファ、送信ペーサ、欠落補完、統計 |
| `taniline/codec` | Thrift Compact、Protobuf、バイト列ユーティリティ |
| `taniline/media` | RTP、SRTP、RTCP |
| `taniline/qr` | QRコード生成 |

サブパスの型は当面ルートの型定義からも参照できる形にし、部品が安定した段階で個別の型定義へ分ける。

## 3. クライアント生成

```js
const client = createClient({
  device: "android-secondary",
  version: undefined,
  storage: createMemoryStorage(),
  fetch: globalThis.fetch,
  stability: {
    jitterTargetMs: 100,
    preferIpv6: false,
    keepaliveMs: 5_000,
  },
});
```

### `createClient(options?)`

| オプション | 型 | 既定値 | 説明 |
|---|---|---|---|
| `device` | `DeviceKind` | `"android-secondary"` | ログインに使う端末種別 |
| `version` | `string` | 実装側の既定値 | 通信時に名乗るアプリ版。未指定を推奨 |
| `storage` | `StorageAdapter` | メモリ保存 | トークン、端末ID、E2EE鍵などの保存先 |
| `fetch` | `typeof fetch` | `globalThis.fetch` | テストやプロキシ用の差し替え |
| `codec` | `AudioCodecFactory` | なし | PCM方式で使うOpus変換器 |
| `stability` | `StabilityOptions` | 下記 | 通話安定化の既定値 |
| `logger` | `Logger` | なし | 秘密情報を含まない診断ログの出力先 |

`DeviceKind` は次のいずれか。

```ts
type DeviceKind =
  | "android"
  | "android-secondary"
  | "desktop-windows"
  | "desktop-mac";
```

- QRログインの通常用途では `android-secondary` を使う。
- `android` は主端末として扱われる可能性があるため、明示した場合だけ使う。
- 保存済みトークンを使う場合、`device` は発行時と一致していなければならない。
  不一致が判明した場合は `AUTH` エラーにする。

### ライフサイクル

```text
created -> authenticating -> ready -> closed
                    \-> failed
ready -> reconnecting -> ready
ready -> closed
```

- `client.state` で現在状態を読める。
- ログイン成功後は、既定でイベント受信も開始する。
- `client.close()` は冪等。進行中の通話、イベント受信、再接続タイマーを止める。
- `close()` 後の再利用は不可。新しいクライアントを作る。

## 4. ログイン

### QRログイン

QRログインで使うX25519秘密鍵は、既定ではログイン処理中のメモリだけに保持し、storage adapterへ書き込みません。再利用目的で保存する場合だけ `persistQrPrivateKey: true` を明示してください。保存先の保護と削除は呼び出し側の責任です。

```js
await client.loginWithQR({
  onQr(url) {
    console.log(url);
  },
  onPin(pin) {
    console.log(pin);
  },
  signal,
});
```

- `onQr(url)` はQRコード化すべきURLを受け取る。AmeCall自体は画面表示をしない。
- QRの有効期限が切れて再発行された場合、`onQr` は複数回呼ばれる。
- 読み取り待機はサーバ指定の回数と間隔から待機期限を決め、即時例外や
  空成功が返っても間隔を空けて待機を続ける。期限切れ時は再発行し、
  最終的に失敗した場合は最後の待機エラーを含む `AmeCallError` を返す。
- `onPin(pin)` は、スマートフォン側へ入力するPINが確定した時点で呼ばれる。
- `signal` で中断できる。中断時は `ABORTED` エラー。
- 成功時は `LoginResult` を返し、保存先へセッション情報を保存する。

### パスワードログイン

```js
await client.loginWithPassword({
  email,
  password,
  pincode,
  onPin(pin) {},
  signal,
});
```

- パスワードは保存しない。ログにも出さない。
- PC版LINEと同じ流れで、端末確認が必要な場合は6桁の認証コードを `onPin` で渡す。
  利用者はメイン端末のLINEアプリへそのコードを入力する。
- `pincode` は6桁の数字で認証コードを指定できる。省略時は毎回ランダムに生成する。
- 認証コード確認後は、鍵チェーン受領、E2EE確定、verifierでの再ログインまで自動で行う。
- 証明書が保存済みで有効な場合は、認証コードなしで完了する場合がある。
- Letter Sealing無効アカウントでE2EEログインが拒否された場合は、通常ログインの
  認証コード手順へ切り替える。
- RSA鍵取得とログイン送信は、接続先と端末ヘッダの候補経路を順に試し、
  HTTP 400等で弾かれた経路から自動で切り替える。
- 認証コードの暗号化形式、LF1応答形式、鍵チェーン復号と確定ハッシュの細部は
  公開資料に基づく実装で、実アカウントでの確認は未実施。失敗時は段階名、
  HTTPステータス、サーバ応答の要点（秘密らしい文字列は伏せる）を含む
  `AmeCallError` を返す。

### トークンログイン

```js
await client.loginWithAuthToken(token, { signal });
```

- トークンを省略した場合は、保存先にあるセッションを使う。
- 保存先にも無い場合は `AUTH` エラー。
- トークンの有効性確認に成功するまで `ready` にしない。

### 保存済みセッションの復元

```js
const restored = await client.restoreSession();
```

- 保存済みセッションが無ければ `false`。
- 期限切れや失効が確定した場合は保存情報を消して `false`。
- 一時的な通信失敗では保存情報を消さず、`NETWORK` エラーを投げる。

### ログアウト

```js
await client.logout({ clearStorage: true });
```

- サーバー側の失効処理が可能な場合は実行し、失敗してもローカル保存情報は消す。
- ログアウト後は `closed` 状態になる。

## 5. イベント

クライアントは依存ゼロの自作イベント機構を持ち、Node.jsの `EventEmitter` と同じ感覚で使える。

```js
client.on("message", (message) => {});
client.once("call:incoming", (event) => {});
client.off("message", handler);
```

実装要件:

- `on`、`once`、`off`、`emit` 相当を持つ。公開するのは `on`、`once`、`off`。
- ハンドラが例外を投げても、他のハンドラと受信処理を止めない。
  例外は `error` イベントへ渡す。`error` ハンドラ自体の例外は握りつぶす。
- イベントは受信順に配送する。再接続で重複したイベントは可能な範囲で除去する。
- 非同期ハンドラの完了は待たない。順序保証が必要な処理は利用者側で直列化する。

| イベント | ペイロード | 説明 |
|---|---|---|
| `ready` | `LoginResult` | ログインとイベント受信の準備完了 |
| `message` | `TextMessage` | テキストメッセージ受信 |
| `call:incoming` | `IncomingCall` | 1対1音声通話の着信 |
| `call:cancel` | `CallCancel` | 着信の取消、相手の切断、時間切れ |
| `disconnect` | `DisconnectInfo` | イベント受信の切断。再接続予定を含む |
| `reconnect` | `{ attempt: number }` | 再接続成功 |
| `error` | `AmeCallError` | 非同期処理やハンドラのエラー |

### `IncomingCall`

```ts
interface IncomingCall {
  id: string;
  from: string;
  kind: "audio";
  receivedAt: number;
}
```

- `id` は応答・拒否に使う不透明な識別子。利用者は中身を解釈しない。
- 応答に必要な秘密情報はクライアント内部に保持し、イベントへ含めない。
- 同じ着信への応答・拒否は一度だけ有効。二度目は `CALL_STATE` エラー。
- 一定時間で失効する。失効後の応答は `CALL_TIMEOUT` エラー。

## 6. プロフィール・友だち・チャット・送信

```js
const profile = await client.getProfile();
const friends = await client.getFriends();
const chats = await client.getChats();
const sent = await client.sendText(friend.mid, "こんにちは");
```

### `getProfile()`

```ts
interface Profile {
  mid: string;
  displayName: string;
  statusMessage?: string;
  pictureUrl?: string;
}
```

### `getFriends(options?)`

```ts
interface Friend {
  mid: string;
  displayName: string;
  statusMessage?: string;
  pictureUrl?: string;
  favorite?: boolean;
}
```

- 既定ではキャッシュを返してよい。`{ refresh: true }` で取り直す。
- 取得できない項目は省略し、空文字で埋めない。

### `getChats(options?)`

```ts
interface ChatSummary {
  mid: string;
  kind: "direct" | "group" | "room" | "unknown";
  title?: string;
  memberMids?: string[];
  lastMessageAt?: number;
  unreadCount?: number;
}
```

### `sendText(to, text, options?)`

- `to` は友だちまたはチャットのMID。
- 空文字だけの本文は `INVALID_ARGUMENT` エラー。
- 戻り値は `{ id, to, sentAt }`。
- E2EEが必要な相手では、鍵が揃う場合だけ暗号化して送る。
  鍵が揃わないのに平文へ落とすことはしない。`E2EE` エラーを返す。
- 自動再送は、サーバーへ届いたか不明な段階では行わない。二重送信を避けるためである。

## 7. 音声インターフェース

### PCM方式（既定）

48kHz、モノラル、16bit PCM、20msフレームを基本単位にする。
1フレームは960サンプルである。

```ts
interface PcmFrame {
  samples: Int16Array;
  sampleRate: 48000;
  channels: 1;
  timestampMs?: number;
}

interface PcmAudioSource {
  frames(signal: AbortSignal): AsyncIterable<PcmFrame>;
  close?(): Promise<void> | void;
}

interface PcmAudioSink {
  write(frame: PcmFrame): Promise<void> | void;
  close?(): Promise<void> | void;
}
```

- `audioSource` は `PcmAudioSource` または `AsyncIterable<PcmFrame>` を受け付ける。
- `audioSink` は `PcmAudioSink` または `(frame) => void` を受け付ける。
- サンプル数が960でないフレームは、不足分を無音で補い、超過分を次フレームへ回す。
  ただし `sampleRate` や `channels` が違う場合は `INVALID_ARGUMENT` エラー。
- PCM方式ではOpus変換器が必要である。`createClient({ codec })` か通話ごとの
  `codec` で注入する。無い場合は発信前に `CODEC` エラーで失敗させる。
  APK版はAndroid標準Opusを注入する想定である。

### Opusパケット方式

すでにOpusへ変換済みの音声を扱う場合に使う。変換器は不要である。

```ts
interface OpusPacket {
  data: Uint8Array;
  durationMs?: 20 | 40;
  sequence?: number;
  timestampMs?: number;
}

interface OpusAudioSource {
  packets(signal: AbortSignal): AsyncIterable<OpusPacket>;
  close?(): Promise<void> | void;
}

interface OpusAudioSink {
  write(packet: OpusPacket): Promise<void> | void;
  close?(): Promise<void> | void;
}
```

- `audioMode: "opus"` を指定する。
- `data` は生のOpusパケットであり、LINE固有の接頭辞はライブラリが付ける。
- `sequence` と `timestampMs` を省略した場合、ライブラリが20ms間隔で採番する。
- 受信側では接頭辞を剥がし、欠落した場合は `data` が空で `lost: true` の
  パケットを渡すかどうかを `emitLostPackets` で選べる。既定は `false`。

### コーデック注入

```ts
interface AudioCodecFactory {
  createEncoder(options: {
    sampleRate: 48000;
    channels: 1;
    frameDurationMs: 20;
    bitrate?: number;
  }): {
    encode(frame: PcmFrame): Uint8Array | null;
    close?(): void;
  };
  createDecoder(options: {
    sampleRate: 48000;
    channels: 1;
  }): {
    decode(packet: Uint8Array | null): PcmFrame | null;
    close?(): void;
  };
}
```

- `decode(null)` は欠落補完の要求である。対応できない変換器は無音フレームを返してよい。
- 変換器の例外は `CODEC` エラーへ変換し、通話を終了させる。

## 8. 1対1通話

### 発信

```js
const session = client.call(friend.mid, {
  audioSource,
  audioSink,
  audioMode: "pcm",
  codec,
  stability: { jitterTargetMs: 120 },
});

session.on("state", (state) => {});
session.on("stats", (stats) => {});
await session.ready;
await session.hangup();
```

- `client.call()` は同期で `CallSession` を返し、接続処理を内部で開始する。
- `session.ready` は音声送受信が可能になった時点で解決する。
  失敗時は `AmeCallError` で拒否される。
- 同時に扱える通話は既定で1つ。通話中の発信は `CALL_STATE` エラー。
  将来の複数通話に備え、内部ではセッション単位で状態を分離する。
- 自分自身への発信は接続前に `INVALID_ARGUMENT` エラー。

### 着信応答と拒否

```js
client.on("call:incoming", async (event) => {
  const session = client.answerCall(event, { audioSource, audioSink });
  await session.ready;
});

await client.rejectCall(event);
```

- `answerCall()` も同期で `CallSession` を返す。
- `rejectCall()` は、相手へ拒否が伝わる方法が仕様上確定している場合だけ送信する。
  確定していない場合はローカルで着信を閉じ、戻り値で `notified: false` を示す。
  拒否できたように見せない。

### `CallSession`

```ts
type CallState =
  | "connecting"
  | "ringing"
  | "in-call"
  | "ending"
  | "ended"
  | "failed";
```

| メンバー | 説明 |
|---|---|
| `id` | セッション識別子 |
| `peerMid` | 相手のMID。グループ通話ではチャットMID |
| `kind` | `"direct"` または `"group"` |
| `state` | 現在状態 |
| `ready` | 音声開始で解決するPromise |
| `ended` | 終了理由で解決するPromise。失敗時も拒否せず理由を返す |
| `muted` | ミュート状態 |
| `on(event, handler)` | `state`、`stats`、`ended`、`error`、`participants` |
| `setMuted(muted)` | ミュート切替 |
| `hangup(reason?)` | 切断。冪等 |
| `stats()` | 現在の統計スナップショット |

動作要件:

- 状態遷移は順序を守り、同じ状態を繰り返し通知しない。
- ミュート中はマイク音声を送らず、無音またはDTX相当の最小送信に切り替える。
  送信自体を止めて相手側で無音判定・切断されないようにする。
- `hangup()` は接続途中でも呼べる。相手が鳴り始めた後の自動再発信はしない。
- 相手が切断した場合は `ended` イベントで理由を通知する。
- 音声ソースが終了した場合は、無音送信へ切り替えて通話自体は維持する。
  ソースの例外は `error` イベントへ出し、無音送信を続ける。
- 音声シンクが遅い場合は古いフレームを捨てる。遅延を積み上げない。

### 統計

```ts
interface CallStatsSnapshot {
  state: CallState;
  startedAt: number;
  connectedAt?: number;
  durationMs: number;
  packetsSent: number;
  packetsReceived: number;
  packetsLost: number;
  lossRate: number;
  jitterMs: number;
  roundTripMs?: number;
  jitterBufferMs: number;
  audioLevelIn: number;
  audioLevelOut: number;
}
```

- `stats` イベントは既定で1秒ごと。`statsIntervalMs: 0` で止められる。
- 音声レベルは0から1の範囲。

## 9. グループ通話

```js
const session = client.joinGroupCall(chat.mid, {
  audioSource,
  audioSink,
});
session.on("participants", (participants) => {});
await session.ready;
```

- 戻り値は1対1と同じ `CallSession`。`kind` は `"group"`。
- `participants` は `{ mid, displayName?, speaking }[]`。
- グループ音声の形式変換（40ms化など）はライブラリ内部で行い、
  利用者は1対1と同じ20ms単位で扱う。
- 参加できない、定員、権限不足などは `CALL_REJECTED` または `PROTOCOL` エラー。

## 10. 安定化オプション

```ts
interface StabilityOptions {
  jitterTargetMs?: number;
  jitterMinMs?: number;
  jitterMaxMs?: number;
  retry?: {
    maxAttempts?: number;
    initialDelayMs?: number;
    maxDelayMs?: number;
  };
  preferIpv6?: boolean;
  keepaliveMs?: number;
  answerTimeoutMs?: number;
  connectTimeoutMs?: number;
  statsIntervalMs?: number;
  onStats?: (stats: CallStatsSnapshot) => void;
}
```

既定値:

| 項目 | 既定値 | 備考 |
|---|---:|---|
| `jitterTargetMs` | 100 | 適応範囲の初期目標 |
| `jitterMinMs` | 60 | 下限 |
| `jitterMaxMs` | 240 | 上限 |
| `retry.maxAttempts` | 3 | 相手が鳴る前の失敗だけ |
| `retry.initialDelayMs` | 500 | 指数バックオフ |
| `retry.maxDelayMs` | 4_000 | 上限 |
| `preferIpv6` | `false` | IPv6失敗時はIPv4へ落とす |
| `keepaliveMs` | 5_000 | 通話中の維持信号 |
| `answerTimeoutMs` | 60_000 | 応答待ち |
| `connectTimeoutMs` | 15_000 | 接続確立まで |
| `statsIntervalMs` | 1_000 | 0で無効 |

再試行の原則:

- 接続先取得、UDP到達、初期合図など、相手が鳴る前の失敗だけ再試行する。
- 相手が鳴り始めた後は、自動で掛け直さない。二重着信を避けるためである。
- 認証失敗、相手の拒否、仕様不一致は再試行しない。
- 再試行のたびに接続先は取り直す。古い接続先を使い回さない。
- 通話中の短い通信断は、ジッターバッファと欠落補完で吸収する。
  一定時間音声も維持信号も届かない場合は `NETWORK` エラーで終了する。

## 11. ストレージ

```ts
interface StorageAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}
```

- 値は文字列だけを扱う。バイナリはライブラリ側でBase64化する。
- 保存するものは、セッショントークン、端末ID、E2EE鍵、必要な同期位置。
- パスワードは保存しない。
- キー名は `taniline:` 接頭辞で名前空間を分ける。
- `createMemoryStorage()` を標準で用意する。
- ファイル保存は実行環境ごとに差があるため、利用者がアダプタを渡す形を基本とする。
  Node.js向けのファイル保存を用意する場合は、権限を所有者のみに絞る。

## 12. エラー

```js
try {
  await session.ready;
} catch (error) {
  if (error instanceof AmeCallError) {
    console.error(error.code, error.message);
  }
}
```

```ts
type AmeCallErrorCode =
  | "AUTH"
  | "NETWORK"
  | "CALL_REJECTED"
  | "CALL_TIMEOUT"
  | "CALL_STATE"
  | "PROTOCOL"
  | "E2EE"
  | "CODEC"
  | "INVALID_ARGUMENT"
  | "ABORTED"
  | "UNSUPPORTED"
  | "UNKNOWN";
```

`AmeCallError` は `code`、`message`、任意の `cause`、`retryable` を持つ。

- エラーメッセージとログに、トークン、パスワード、鍵、接続先の秘密情報を含めない。
- サーバー応答の生データは、秘密情報を除去した場合だけ `cause` や診断情報へ入れる。
- `retryable` は、同じ操作を再試行してよい場合だけ `true`。

## 13. 実装担当への必須条件

1. 公開APIの形はこの文書を正とし、内部都合で変えない。
2. 未対応の機能は `UNSUPPORTED` エラーで明示し、成功したように見せない。
3. 着信応答に必要な秘密情報はイベントへ出さない。
4. 通話の送信ペーシングは単調時計で補正し、遅れをバースト送信で取り返さない。
5. 受信音声は順序入れ替え、重複、遅延、欠落を吸収してからシンクへ渡す。
6. 切断処理は冪等にし、タイマー、UDPソケット、音声ソースを必ず解放する。
7. 再接続時はイベントの重複配送を可能な範囲で防ぐ。
8. テストではネットワークを使わず、通信関数と時計を差し替えられる形にする。
