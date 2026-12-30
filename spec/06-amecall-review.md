# 06 AmeCall v0.1.0 レビューと全体取り込み計画

- 状態: レビュー完了（計画のみ。取り込み実装・push は未実施）
- 観測日: 2026-12-30
- 対象: AmeCall v0.1.0（`analysis/amecall/` に展開済み。MIT、
  著作権 黑蘿 アメジスト。コードは実行せず静的読解のみ）
- 決定: Tanishi 2026-12-30「クレジット入れて一部取り込んでいい」→
  同日 20:33「まるごと取り込んじゃってもいい、認証系とか」。
  よって本書は**全体を土台として取り込む前提**で書く。
  LINEJS 等ほかのライブラリにはこの許諾は及ばない
  （仕組み参照のみ・コード非コピー、DESIGN.md §2 のまま）。

## 1. AmeCall の概要と成熟度

- Node.js 20+ / Bun 想定、実行時依存ゼロの JavaScript ライブラリ。
  TypeScript 型定義（`.d.ts`）同梱。
- 主張する機能: QR / パスワード / トークンログイン、プロフィール・
  友だち・チャット一覧、テキスト送受信、1:1 音声通話
  （発信・着信応答・拒否）、グループ音声通話参加、PCM / Opus
  パケット両方式、適応型ジッターバッファ・欠落補完・ドリフト補正
  ペーシング、通話統計。自前 Opus CELT エンコーダ/デコーダ
  （SILK/ハイブリッド非対応）、RTP/SRTP/RTCP、Thrift Compact、
  Protobuf、QR 生成を自前実装。
- **成熟度の注意**: README 自身が「0.1.0 開発中、実アカウントでの
  通話確認が終わるまで安定版として扱わない。実装済み＝モックテスト
  （146件と主張）で検証済みの意味」と明記している。本レビューでは
  コードを実行していないため、テスト件数も実サーバー挙動も未検証。
  「実装がある」ことと「公式アプリ相手に通話が成立する」ことは別。

主要モジュール規模: `src/call/session.mjs` 1,267行、
`src/call/planet.mjs` 807行、`src/call/cassini.mjs` 823行、
`src/media/srtp.mjs` 400行、`src/media/rtcp.mjs` 323行、
`src/opus/celt-decoder.mjs` 1,503行、`src/opus/celt-encoder.mjs`
1,132行、`src/line/client.mjs` 約1,600行、`docs/API.md` 594行。

## 2. 認証・通信と spec/03・04 の照合

### 2.1 QR ログイン（ForSecure）

フローは spec/03 の7段階と一致する:
`createSession` → `createQrCodeForSecure` → `checkQrCodeVerified`
（ロングポーリング）→ `verifyCertificate` → `createPinCode` →
`checkPinCodeVerified`（ロングポーリング）→
`qrCodeLoginV2ForSecure`。パスも `/acct/lgn/sq/v1` と
`/acct/lp/lgn/sq/v1` で一致。QR URL への `secret`（X25519 公開鍵
base64、URL エンコード）+ `e2eeVersion=1` 付与も一致。

フィールド表の照合（spec/03 は公式 APK 15.21.3 / 26.20.0 両版で
TField 定数を復元済み）:

| 項目 | spec/03（APK復元） | AmeCall | 判定 |
|---|---|---|---|
| args 包み | フィールド1 `request` | 同じ | 一致 |
| result 包み | 0 `success` / 1 `e` | 同じ | 一致 |
| CreateQrCodeForSecureResponse | 1 callbackUrl、2 longPollingMaxCount、3 longPollingIntervalSec、4 nonce **STRING** | 番号・名前一致。nonce は **binary** として扱う | 型のみ不一致（下記） |
| QrCodeLoginV2ForSecureRequest | 1 authSessionId、2 systemName、3 modelName、4 autoLoginIsRequired、5 nonce STRING | 完全一致 | 一致 |
| QrCodeLoginV2Response | 1 certificate、2 accessTokenV2、3 tokenV3IssueResult、4 mid、9 lastBindTimestamp、10 metaData map<string,string> | 完全一致（5〜8 欠番も同じ） | 一致 |
| TokenV3IssueResult | 1 accessToken、2 refreshToken、3 durationUntilRefreshInSec、4 refreshApiRetryPolicy、5 loginSessionId、6 tokenIssueTimeEpochSec | 完全一致 | 一致 |

- nonce の型不一致: APK では送受とも STRING。AmeCall は受信側を
  binary とみなし base64 化して送り返す。Thrift Compact では
  STRING と binary は同じワイヤ型（長さ付きバイト列）なので、
  値が base64 文字列として届くなら base64 化は二重符号化になり得る。
  AmeCall は段階7の nonce に **PIN を優先**し、失敗したら
  nonce（base64 化したもの）で再試行する二段構えで、spec/03 の
  未確認事項「nonce の正体（段階2の nonce か PIN か）」を両対応で
  吸収している。実接続でどちらが正か確定させること。
- 証明書で PIN 省略、verifyCertificate 失敗時は PIN へ進む、という
  状態遷移も spec/03 と一致。QR 失効時はセッション再発行
  （最大5回）。ロングポーリングには `x-line-session-id` ヘッダーと
  `x-lst` を付ける（spec/03 では未確認だった候補が具体化）。
- QR 用 X25519 秘密鍵をストレージに保存している点は spec/03 の
  「メモリ内のみ・保存しない」方針と異なる。取り込み時に見直す
  （E2EE 鍵チェーン復号に必要でも、保存するなら権限・暗号化を検討）。
- metaData（E2EE 鍵チェーン）の復号手順も実装されている
  （共有秘密からの鍵導出候補を複数試す方式）。spec/03 では未確認
  だった部分で、M3 の有力候補だが実接続未検証。

### 2.2 デバイス種別・ヘッダー・接続先

- デバイスプロファイル4種: `ANDROID`（26.6.2）、
  `ANDROIDSECONDARY`（26.6.2、既定）、`DESKTOPWIN`（9.7.0.3556）、
  `DESKTOPMAC`（8.7.0）。spec/03 の候補一覧と整合し、
  「DESKTOPWIN で受け付けられるバージョン文字列」への具体候補が
  得られた（未検証）。
- ヘッダー: `x-line-application`（種別・バージョン・システム名・
  システムバージョンをタブ区切り）、`user-agent: Line/<version>`、
  `content-type: application/x-thrift; protocol=TCOMPACT`、
  `x-lal: ja_JP`、`x-lhm: POST`、認証時 `x-line-access`、
  ロングポーリング時 `x-lst`。応答の `x-line-next-access` で
  トークン差し替え、`x-lc` をステータスとして読む。
  spec/03・04 では未確認だった集合への具体案として価値があるが、
  必須・任意の別は実接続まで未確定。
- 接続先ホスト: 既定 `legy.line-apps.com`。QR ログインは
  `legy-jp.line-apps.com` を優先し、失敗時の候補として両方を持つ
  （ただし現行コードは先頭候補のみ使用）。spec/03 の
  「legy-jp / legy で出典が食い違う」問題への一つの答え。
- トークン更新: `/EXT/auth/tokenrefresh/v1` の `refresh`
  （spec/03 の候補と一致）。サーバーコード 119 で自動リフレッシュ
  再試行。パスワードログインは RSA 暗号化 + `/api/v4p/rs`
  （ANDROID 系）/ `/api/v3p/rs`、E2EE ログイン確認 `/LF1` 等も
  実装済みで、うちには無い資産。

### 2.3 TalkService 系（spec/04 との照合）

- メソッド→パス対応の具体案: `getProfile` / `getLastOpRevision` /
  `getAllContactIds` / `getAllChatMids` / `getChats` /
  `sendMessage` は `/S4`、`sync` は `/SYNC4`、`getContactsV3` は
  `/RE4`、通話経路系は `/V4`。spec/04 の LEGY 設定 enum
  （NORMAL /S4、CALL /V4 等）と矛盾しない。ただし `/SYNC4` と
  `/RE4` は spec/04 の設定 enum 表に無かったパスで、要裏取り。
- スキーマ一致: Profile、Contact（50 premiumBlocked /
  51 hiddenFromList 含む＝26.20.0 相当）、Chat、Operation、
  SyncRequest、GetChats/GetAllChatMids の args、TalkException
  （1 code、2 reason、3 parameterMap）は spec/04 と一致。
  `getContactsV3` の例外フィールド 1〜4（be/ce/te/ere）も一致。
- **不一致（要修正）**: Message スキーマのフィールド番号が
  spec/04 とずれている。AmeCall は text=7、hasContent=9、
  contentType=10、contentMetadata=12、chunks=14、updatedTime=19
  等だが、APK 復元（両版一致）では text=10、hasContent=14、
  contentType=15、contentMetadata=18、chunks=20、updatedTime=28。
  AmeCall 側は旧世代か別サービスの Message と推定され、このままでは
  sendMessage / sync 受信の本文が壊れる可能性が高い。取り込み時に
  spec/04 の表で置き換えること（うちの core 側 types は spec/04
  準拠で実装済み）。
- sync 状態（revision 等）の永続化、初期 revision は
  `getLastOpRevision` で取得、という spec/04 の未確認事項への
  具体案も含む。contentType=0（NONE）でテキスト送信する点は
  うちの TalkClient の既定と同じ未検証候補。

## 3. グループ通話の仕組み

### 3.1 経路取得

1. `/V4` で `getGroupCall`（chatMid）を呼び、既存グループ通話の
   有無を見る（失敗は「通話なし」として握りつぶす）。
2. `/V4` で `acquireGroupCallRoute` を呼ぶ: chatMid、mediaType=1、
   isInitialHost（既存通話がオンラインでなければ true）、
   capabilities=["AUDIO", "VIDEO"]。
3. 再試行時は経路を取り直す（古い経路を使い回さない）。

経路応答スキーマには token、cscf / mix / polaris / orion の
アドレス群、hostMid、proto、voipAddress / voipUdpPort /
voipTcpPort、fromZone、commParam、voipAddress6、stnpk 等があるが、
実際に UDP 接続先として使うのは voipAddress（または IPv6 版）と
voipUdpPort、鍵交換に使うのは commParam 内の相手 P-256 公開鍵
（mpkey）のみ。cscf / mix / polaris / orion は未使用。
1:1 は `acquireCallRoute`（宛先、callType=1、fromEnvInfo に
端末名）で、フェイク通話経路は拒否する。

### 3.2 Planet / Cassini トランスポート

- 経路の UDP エンドポイントへ接続（IPv4 優先、IPv6 候補あり）。
  エフェメラル P-256 ECDH。mpkey は 33 バイト圧縮公開鍵必須。
- HMAC-SHA512 の段階導出で方向別トランスポート鍵を作る。
  初回フレームに 49 バイトのブートストラップ接頭辞
  （自公開鍵33 + seed16）。
- フレーム: 長さを含むシャッフル済みチャンクヘッダー、種別・
  フラグ・本文長・シーケンスの固定ヘッダー、AES-128-CTR 暗号化、
  HMAC-SHA256 タグ16バイト。
- Cassini は protobuf 形式のヘッダー+本文。ヘッダーに userId、
  msgId、セッション UUID、自公開鍵、時刻、nonce 群、本文タグ。
  本文に通話 UUID、メッセージ名、任意 params JSON、デバイス情報、
  ペイロード。
- メッセージ種別: setup / conn / rel / info / verify /
  participate の req/rsp、keepalive、exchange_app_str_data、
  subscribe_req。ただし **subscribe_req は定義のみで送信箇所なし**。
- `info_req` には自動で `info_rsp`、`rel_req` には `rel_rsp` を
  返して終了。切断時は rel_req（理由と自 MID 付き）を送る。
- RTP らしく見えるデータグラムはメディア処理へ、それ以外は
  Planet/Cassini として復号を試みる。

### 3.3 参加手続き（participate）

1. 経路取得 → Planet 接続。
2. `participate_rsp` / `rel_req` の待ち受けを先に登録してから
   `participate_req` を送る。送信内容:
   - roomId（= chatMid）、経路 token
   - offer（メディア鍵材料を含む、§3.4）
   - credential: 経路 token を鍵、通話 UUID をメッセージとする
     HMAC-SHA256
   - userAgent（既定は Android 系の文字列）、deviceId（任意）
   - fromZone（経路のゾーン）、svcId / tgtSvcId ともに
     `groupcall.audio`、subsType=1
   - Cassini 本文の deviceInfo にも同じ userAgent
3. 完全な最終 `participate_rsp` を待つ（不完全な中間応答は
   タイムアウトまで許容）。
4. 応答に mChanId、空でない sendIds / recvIds が必須。
   **自 RTP SSRC = sendIds[0]**（サーバー割当）。
   memberMids があれば参加者一覧として公開（speaking は常に false）。
5. keepalive 開始（サーバー指定 aliveRptInterval 優先）。
   応答の answer / offer から相手メディア鍵材料を取り、送受信開始。

スキーマには stid / gsid / gmsid / speaker（真偽）も定義されて
いるが、グループ参加コードは**送っていない**。表示名、
ue_extra_info、ALI のような付随情報も参加リクエストに無い。

### 3.4 offer とメディア鍵

- エフェメラル P-256 鍵ペア、33バイト圧縮公開鍵、ランダムな
  32bit メディア鍵 ID、16バイト nonce、30バイト media secret。
- メディアレコード既定1件: name=audio、有効、ビットレート
  32,000、kind=1、rtpId/rtpPort/rtcpId=0。
- 鍵導出モードが複数実装されている。既定はグループが
  「送信者 media secret 起点」、1:1 が別モード。`auto` は受信鍵
  候補を順に試し、SRTP 復号に成功した候補に固定する。
  導出結果30バイトを SRTP マスター鍵16 + マスターソルト14 に分割。
- **注意**: 候補が複数ある＝作者自身も正解を確定できていない。
  実機検証で公式クライアント/サーバーが受け付けるモードを
  特定する必要がある。

### 3.5 メディア送信・受信

- グループ送信ペーサ 40ms 周期。20ms Opus フレーム2個を
  EAS2 形式で束ねる（code-0 モノラル20ms、同 TOC config 前提。
  code-3 化しフレーム数2、CELT フレームに activity bitmap
  1バイト付加）。
- 接頭辞バイト: 最初の2パケットは 0x00、以降 0x10
  （この遷移の意味は未検証）。
- RTP: ペイロードタイプ **111**、ヘッダー拡張プロファイル
  0x0240（拡張データ空）、シーケンスはランダム開始で +1、
  タイムスタンプはランダム開始で +1920/パケット（48kHz で40ms）。
  SSRC はサーバー割当 sendIds[0]。SRTP 保護して Planet の
  UDP へ送る。
- ミュート・音源欠落時は無音フレームを送り続け、送信を止めない。
  初期プローブバーストは見当たらない（参加・メディア確立後に
  通常ペーサで開始）。
- 1:1 は 20ms 周期・1フレーム/パケット・接頭辞 0x00・
  タイムスタンプ +960。PT111 と拡張プロファイルは共通。
- 受信: SRTP 復号（鍵候補を試行）→ RTP 解析 → EAS2 分解 →
  ジッターバッファ（既定 目標100ms / 最小60ms / 最大240ms）→
  20ms ペーサで取り出し。PCM 方式は Opus 復号+欠落補完して
  48kHz モノラルを sink へ、Opus 方式はパケットをそのまま渡す。
- 30秒間メディアも制御も届かなければ通話を失敗させる
  ウォッチドッグあり。

### 3.6 音声・Opus モジュール

- `src/audio/`: 適応型ジッターバッファ、送受信ペーサ、欠落補完
  （PLC）、リングバッファ、通話統計。
- `src/opus/`: パケット解析、自前 CELT エンコーダ/デコーダ、
  コーデックファクトリ。PCM 方式では外部コーデック注入も可能。
  CELT のみ対応で SILK/ハイブリッド非対応のため、公式アプリが
  送るフレーム形式によっては復号できない可能性がある。
  大規模な自前実装なので、取り込み前にテストベクタで検証すること。

## 4. DESIGN.md §4.3 仮説との照合

| 仮説（公式との差分候補） | AmeCall | 判定 |
|---|---|---|
| RTCP フィードバック約200ms周期 | RTCP モジュール（SR/RR/BYE 生成・解析、SRTCP）はあるが、セッションから定期送信する配線が見当たらない | **満たしていない** |
| PT127 FEC/冗長並行ストリーム | 無し。音声は PT111 のみ。EAS2 の束ね・activity bitmap は FEC ではない | **満たしていない** |
| 初期プローブバースト無し | 見当たらない。参加後に通常ペーサで送信開始（先頭2パケットの接頭辞 0x00→0x10 遷移のみ） | 満たしている（静的読解の範囲） |
| keepalive 約10秒 | Cassini keepalive + 1バイト UDP データグラムを送る。既定5秒、サーバー指定 aliveRptInterval で上書き（1000未満は秒と解釈、250ms〜1時間にクランプ） | 仕組みはある。周期はサーバー指示次第で、既定は10秒ではない |
| 参加情報の付随データ（表示名・ue_extra_info・ALI 等） | 無し。stid/gsid/gmsid/speaker はスキーマ定義のみ未送信。subscribe_req も未送信 | **満たしていない** |

結論: AmeCall は Planet/Cassini/メディアの一式が揃った検証可能な
候補だが、**グループ送信が公式に聞こえない問題の仮説を解消して
いるわけではない**。RTCP 定期送信・FEC・付随情報・subscribe の
有無は、実機で1要素ずつ変えて切り分ける対象として残る。

## 5. 安全性確認

- 方法: 静的読解と grep のみ。コードは実行していない。
  完全な監査ではない。
- 通信先: HTTPS は `https://<endpoint><path>` 形式で、endpoint は
  legy 系ホスト（設定変更可）。UDP は経路応答の voipAddress。
  第三者への送信先は見当たらなかった。
- `eval`、`Function`、`child_process`、`exec`、`spawn` の
  使用は `src` 内に見当たらなかった。
- トークン・認証情報の用途は LINE への認証ヘッダーと通話
  credential 導出のみ。デバッグコールバックやログに秘密値そのもの
  を出す箇所は確認範囲では見当たらなかった（応答抜粋は長い
  英数字列を伏せる処理あり）。
- 注意点（取り込み時に直す候補）:
  - QR 用 X25519 秘密鍵をストレージへ平文保存している。
  - パスワードログインは認証情報を扱うため、ログ・保存の扱いを
    うちの規約（0600、ログに出さない）に合わせる。
  - endpoint を設定で差し替えられるため、利用者が意図しない
    ホストへトークンを送らないよう既定と検証を明確にする。

## 6. うちの core との重複整理と推奨

現行 `packages/core`（TypeScript、約642行）:
Thrift Compact コーデック、QR ログイン（ForSecure）、TalkClient
（getProfile / sendMessage / getAllChatMids / getChats / sync）。
モックテストのみで実サーバー未検証。

重複対応表:

| 領域 | AmeCall | うちの core | 整理 |
|---|---|---|---|
| Thrift Compact | 自前実装（スキーマ駆動） | 自前実装（動的 TValue） | 片方に寄せる。スキーマ駆動の方が AmeCall 全体と整合 |
| QR ログイン | 7段階+証明書+PIN/nonce両対応+鍵チェーン復号候補 | 7段階（鍵チェーン復号なし） | AmeCall 側が上位互換 |
| パスワード/トークン/リフレッシュ | あり | なし | AmeCall のみ |
| Talk 基本機能 | プロフィール・友だち・チャット・送受信・sync ループ | 基本5メソッド | AmeCall 側が広い。ただし Message スキーマ要修正 |
| 通話・メディア・音声・Opus | 一式あり | なし | AmeCall のみ |
| 型・言語 | JS + .d.ts | TypeScript | うちが優位 |
| 仕様の裏付け | 実装のみ（出典不明） | APK 復元フィールド表（spec/03・04） | うちが優位。照合の物差しとして保持 |

**推奨: AmeCall を土台として全体を取り込み、core は畳む。
ただし spec/03・04 の APK 復元表を正として、食い違うスキーマ
（Message 等）はうちの表で修正する。**

理由:
- 通話が差別化ポイントであり、Planet/Cassini/メディア/音声/Opus の
  一式は自前で書き直すと M5・M6 が大きく遅れる。認証も
  パスワード・リフレッシュ・鍵チェーン復号候補まで含み上位互換。
- core の実装量は約642行と小さく、畳む損失は小さい。core の価値は
  コードより spec/03・04 の裏付け（APK 両版一致のフィールド表）に
  あり、それは仕様書として残る。
- 逆に「core を残して通話だけ足す」案は、Thrift・認証・セッション
  管理が二重になり、通話側が AmeCall の client/transport 前提で
  書かれているため接続層の維持コストが恒常的にかかる。
- ただし AmeCall は実アカウント未検証（作者明記）。土台化は
  「動く前提」ではなく「検証対象を一本化する」判断であり、
  M1/M2/M5/M6 の合格条件（サブ垢+公式アプリ実機）は変えない。

TypeScript 化: 全面即時変換はしない。まず JS のまま取り込み
`.d.ts` を維持して実機検証を先に通し、その後モジュール単位で
TS 化する（変換のたびにクレジットヘッダーを保持）。理由は、
未検証コードを変換すると「変換ミス」と「プロトコル不一致」の
切り分けができなくなるため。公開 API の型だけ先に整える。

## 7. 取り込み計画

### 7.1 リポジトリ構成案

```
packages/
  taniline/        AmeCall 全体を土台にした本体（当面 JS + .d.ts）
    src/line/      認証・transport・schemas・client
    src/call/      session / planet / cassini
    src/media/     rtp / srtp / rtcp
    src/audio/     jitter / pacer / plc / ring / stats
    src/opus/      CELT codec / packet
    src/codec/     thrift-compact / protobuf / bytes / qr
  core/            畳む（移行完了後に削除。spec は残す）
spec/              仕様・provenance（APK 復元表が正）
NOTICE             AmeCall の著作権・ライセンス全文
```

- パッケージ名は `@taniline/core` の継続か単一 `taniline` 化かを
  実装着手時に決める（利用者向けは単一パッケージが簡単）。
- examples（echo-bot 等）は取り込み対象に含めてよいが、
  認証情報を扱うサンプルは注意書きを付ける。
- AmeCall のテスト（モック146件と主張）も取り込み、CI で回す。
  ただしテスト通過は実機合格ではないことを README に明記する。

### 7.2 クレジット表記案

MIT の条件（著作権表示と許諾文の保持）を満たしつつ、出典を
追える形にする:

1. ルート `LICENSE`: TaniLine 自体の MIT（Copyright Tanishi）を維持。
2. ルート `NOTICE`（または `THIRD_PARTY_NOTICES.md`）:
   AmeCall の著作権表示（黑蘿 アメジスト）と MIT 許諾文全文、
   取り込んだバージョン v0.1.0 と日付、改変の有無を記載。
3. README: 「通話・認証基盤は AmeCall v0.1.0（黑蘿 アメジスト、
   MIT）を土台に取り込み、改変した」旨と NOTICE へのリンク。
4. ファイルヘッダー: 取り込んだ各ファイル冒頭に
   「Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト,
   MIT License. See NOTICE.」相当の一行（改変したファイルは
   その旨も）。TS 化後も保持する。
5. `spec/provenance.md`: 取り込みの経緯・範囲・検証状態を記録
   （本書と対応付ける）。

### 7.3 取り込み時の修正リスト（実装着手時の必須項目）

- Message スキーマを spec/04 のフィールド表に合わせる。
- QR nonce の型・値（PIN か段階2 nonce か）を実接続で確定し、
  二段構えを整理する。
- QR 用秘密鍵の平文保存を見直す（メモリ内保持か、保存するなら
  権限・暗号化）。
- `/SYNC4`・`/RE4` パスとメソッド→パス対応を実接続で裏取る。
- デバイスプロファイルのバージョン文字列が現行サーバーに
  受け付けられるか確認する（ANDROIDSECONDARY 既定の是非含む。
  セカンダリ端末として登録される点は利用者へ明示）。
- メディア鍵導出モードを実機で特定し、候補試行（auto）は
  残す場合も既定を確定値にする。
- RTCP 定期送信・FEC・参加付随情報・subscribe_req は
  §4 の切り分け対象として、実装追加の要否を実機結果で決める。

### 7.4 実機検証手順案（サブ垢のみ）

1. モックテスト一式を CI で通す（取り込み直後の回帰確認）。
2. サブ垢で QR ログイン（PIN 経路と証明書省略経路の両方）。
   nonce の正体、ホスト（legy-jp 優先の是非）、ヘッダー集合を確定。
3. getProfile / getChats / sendMessage / sync 受信で M2 相当を確認。
   Message スキーマ修正の前後で本文が壊れないことを見る。
4. 1:1 通話: 発信・着信応答・拒否、双方向音声、切断。
   メディア鍵モードと CELT 復号可否（公式アプリのフレーム形式）を
   ここで確定する。
5. グループ通話: 参加と受信を先に確認し、次に送信を公式アプリ
   参加者に聞いてもらう。
6. グループ送信が聞こえない場合、パケットキャプチャで公式アプリと
   比較し、1要素ずつ変える: RTCP フィードバック周期、PT127 FEC、
   keepalive 周期、接頭辞 0x00→0x10、SSRC/sendIds、participate
   内容（speaker/stid/gsid/gmsid、表示名等の付随情報）、
   subscribe_req、メディア鍵モード、EAS2 activity bitmap。
7. 各段階の成否とエラーコードのみ記録し、トークン・個人情報は
   記録しない。合格した項目から spec/03・04・本書の確信度を上げる。

## 出典・provenance

- AmeCall v0.1.0（MIT、著作権 黑蘿 アメジスト）。Tanishi の
  ネッ友作。2026-12-30 に zip で受領し `analysis/amecall/` へ展開。
  Tanishi の決定により、クレジット表記を入れて全体を土台として
  取り込んでよい。
- 本書は静的読解による要約であり、AmeCall のコード断片は含まない。
- 照合先: DESIGN.md §4.3、spec/03（QR ログイン、APK 15.21.3 /
  26.20.0 復元）、spec/04（TalkService、APK 両版復元）。

## 確信度

| 項目 | 確信度 | 根拠・残る不確実性 |
|---|---|---|
| QR フロー・フィールド表の一致 | 確定 | spec/03 の APK 復元表と AmeCall スキーマの直接照合 |
| Message スキーマの不一致 | 確定 | spec/04 の APK 復元表（両版一致）と AmeCall スキーマの直接照合 |
| グループ通話の手順・送信内容 | 確定（コード上） | session/planet/cassini の静的読解。実サーバー挙動は未検証 |
| §4.3 仮説の判定 | 推定 | 静的読解で「送信配線なし」を確認。実行時生成の可能性は完全には排除できない |
| 安全性（不審な送信先等なし） | 推定 | 静的読解+grep の範囲。実行・完全監査は未実施 |
| 実アカウントで通話が成立するか | 未確認 | 作者自身が未検証と明記。サブ垢実機検証が必要 |
| メディア鍵導出の正解モード | 未確認 | 候補複数実装。実機で特定が必要 |
