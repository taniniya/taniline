# QR ログイン（セカンダリデバイス認証）

状態: ドラフト（2026-12-30）。実接続での検証は未実施。
本書は既存実装の「仕組み」の参照と公式 APK の静的抽出候補から起こした
もので、コード・型定義・文書の持ち込みはしていない（DESIGN.md §2）。
項目ごとの確信度は末尾の表にまとめる。

## 観測事実

### 位置づけと方式の世代

- QR ログインは、スマホの公式アプリ（プライマリ）で QR を読み取り、
  セカンダリデバイス（デスクトップ等）としてログインする手続き。
- 方式には旧来の `createQrCode` + `qrCodeLoginV2` と、
  新しい `createQrCodeForSecure` + `qrCodeLoginV2ForSecure`
  （以下 ForSecure）の2世代がある。
- 既存実装の公開情報では、現行の公式アプリ（26 系）では
  ForSecure が必須で、旧来方式はサーバー側で失効扱いになるとされる。
  自前実装は ForSecure を正とし、旧来方式は実装しない前提で進める。

### エンドポイントとトランスポート

- QR ログイン専用の Thrift サービス
  （SecondaryQrCodeLoginService 相当）への HTTPS POST。
  通常リクエスト用とロングポーリング用でパスが分かれる。
  - 通常: `/acct/lgn/sq/v1`
  - ロングポーリング: `/acct/lp/lgn/sq/v1`
- ホストは LEGY 系（例: `legy-jp.line-apps.com`、
  既存実装の既定は `legy.line-apps.com`）。地域でホストが
  変わるか、どちらが正かは未確認。
- 本文は Thrift Compact Protocol（spec/01 参照）。
  メソッド名を含むメッセージ枠（プロトコル ID、バージョン/種別、
  シーケンス ID、メソッド名）に続き、引数 struct が入る。
  引数は「フィールド1 = リクエスト struct」という包み方が観測されている。
- 応答も同様に包まれ、成功時は結果 struct、失敗時は例外 struct
  （コードと理由文字列）が返る形とされる。正確なフィールド番号は未確認。

### ヘッダー

観測・参照できた候補は以下。正確な必須集合と値は未確認。

| ヘッダー | 値の例・形式 | 備考 |
|---|---|---|
| Content-Type | `application/x-thrift; protocol=TCOMPACT` または `application/x-thrift` | 表記ゆれあり |
| Accept | `application/x-thrift` | 既存実装の既定 |
| User-Agent | `Line/<アプリバージョン>` | |
| X-Line-Application | `<デバイス種別>\t<バージョン>\t<OS名>\t<OSバージョン>`（タブ区切り） | デバイス申告の本体 |
| x-lal | `ja_JP` 等のロケール | |
| x-lhm | `POST` | |
| x-lst | ロングポーリング時の待ち時間（ミリ秒、例 150000） | ポーリング系のみ |
| X-Line-Access | アクセストークン | ログイン完了後の通常リクエスト用。**QRロングポーリング（checkQrCodeVerified / checkPinCodeVerified）では authSessionId をこのヘッダーで送る**（2026-12-30実測: x-line-session-id では403、x-line-access でロングポーリング成立。仕組みはLINEJS参照） |

- 応答ヘッダー `x-line-next-access` でトークンが差し替えられる
  場合があるとされる（ログイン後も含む全般の話）。

### デバイス種別

- X-Line-Application 先頭のデバイス種別として
  `DESKTOPWIN` / `DESKTOPMAC` / `ANDROID` / `ANDROIDSECONDARY` /
  `IOS` / `IOSIPAD` / `WATCHOS` / `WEAROS` / `CHROMEOS` 等が
  参照できる。種別ごとに申告するアプリバージョン・OS 名・
  OS バージョンの組が決まっており、組み合わせが古い・不整合だと
  サーバーに弾かれる（アップグレード要求エラー等）。
- 本プロジェクトの第一候補は `DESKTOPWIN`（既存運用で実績のある種別）。
  ただし現行サーバーが受け付ける正確なバージョン文字列は未確認で、
  実装時にサブ垢で確認する。

### 手続きの流れ（ForSecure）

7段階の状態機械として観測されている。

1. **createSession**
   - 空のリクエストを送り、認証セッション ID
     （`authSessionId`、UUID 様の文字列）を受け取る。
   - 以降の全呼び出しはこの ID を参照する。
2. **createQrCodeForSecure**
   - 送る: 認証セッション ID。
   - 返る: QR の元になる `callbackUrl`、ロングポーリングの
     最大回数（`longPollingMaxCount`）と間隔秒
     （`longPollingIntervalSec`）、サーバー生成の `nonce`
     （32 バイト程度のバイナリとされる）。
   - クライアントはこの時点で E2EE 用の Curve25519 鍵ペアを
     その場で生成し、公開鍵を `secret` パラメータとして
     callbackUrl に付け、`e2eeVersion=1` と合わせて QR 化して表示する。
     QR の秘密鍵側はログイン完了まで保持し、保存はしない。
3. **checkQrCodeVerified**（ロングポーリング用パス）
   - 送る: 認証セッション ID。スマホで QR が読み取られ
     許可されるまでサーバーが応答を保留する。
   - タイムアウトや空応答の場合は、最大回数・間隔の範囲で繰り返す。
4. **verifyCertificate**
   - 送る: 認証セッション ID と、前回ログインで保存した
     デバイス証明書（あれば）。
   - 証明書が有効なら PIN 確認（5〜6）を省略できる。
   - 証明書が無い・無効でも、この呼び出し自体が状態遷移として
     必須とされる（失敗しても次へ進む）。
5. **createPinCode**（証明書で省略できなかった場合）
   - 送る: 認証セッション ID。返る: 6桁の PIN 文字列。
   - 利用者はスマホ側でこの PIN を入力・確認する。
   - QR 未読取の段階で呼ぶと状態エラー（コード100系）になるため、
     順序を守る。エラー時は間隔を空けて再試行する観測もある。
6. **checkPinCodeVerified**（ロングポーリング用パス）
   - スマホ側で PIN が確認されるまで待つ。
7. **qrCodeLoginV2ForSecure**
   - 送る: 認証セッション ID、端末名（`systemName`）、
     機種名（`modelName`）、自動ログイン要否
     （`autoLoginIsRequired`、通常 true）、そして `nonce`。
   - `nonce` の正体は出典で食い違う。段階2で受け取った
     サーバー nonce をそのまま返すという記述が複数ある一方、
     PIN を入れるとする記述もある。本書では「段階2の nonce」が
     優勢と見て採用候補とし、実接続で確定させる（未確認）。
     型もバイナリか文字列（base64 等）か未確認。
   - 返るもの（後述）を受け取ってログイン完了。

### ログイン結果とセッション保存

段階7の応答に含まれる要素として以下が参照できる。

- `certificate`: 次回ログインで PIN を省略するためのデバイス証明書。
  保存必須。
- アクセストークン: 旧形式の `accessTokenV2` と、
  新形式の `tokenV3IssueResult` の両方が観測されている。
  後者にはアクセストークン、リフレッシュトークン、
  リフレッシュまでの秒数、リトライ方針、ログインセッション ID、
  発行時刻などが含まれる。
- `mid`: 自分のアカウント ID。
- `metaData`: E2EE ログイン用メタデータ。エラーコード、鍵 ID、
  公開鍵、暗号化された鍵チェーン（`encryptedKeyChain`）を含む
  struct とされる（Chrome 拡張系の観測）。一方で map 型とする
  記述もあり、型とフィールド番号は未確認。
- `lastBindTimestamp` 等の付随情報。

セッションとして保存すべき要素（自前設計の前提）:

- アクセストークン、リフレッシュトークン、リフレッシュ期限
- デバイス証明書（certificate）
- mid、申告したデバイス種別とバージョン
- 復号済み E2EE 鍵チェーンと鍵 ID（M3 で詳細化）
- 保存ファイルは権限 0600、トークン・鍵はログに出さない
  （DESIGN.md §4.1）。

トークン更新は専用パス（`/EXT/auth/tokenrefresh/v1` とされる）や
応答ヘッダーによる差し替えで行われる。詳細は別仕様とする。

### E2EE 鍵の受け取り

- QR に埋めた公開鍵に対し、スマホ側が ECDH で共有秘密を作り、
  アカウントの E2EE 鍵チェーンを暗号化して段階7の
  `metaData.encryptedKeyChain` として返す、という流れが観測されている。
  `metaData.publicKey` はその復号に使う相手側公開鍵とされる。
- クライアントは QR 生成時に作った秘密鍵で共有秘密を再現し、
  鍵チェーンを復号する。鍵導出・暗号方式の正確な手順は未確認
  （SHA-256 系の導出と AES 系の復号という候補はあるが、
  出典が古い APK 解析のため採用しない。M3 で実観測から確定させる）。
- ログイン直後に、サーバー登録済みの E2EE 公開鍵と手元の鍵が
  一致するか検証する手順が既存実装にある。鍵が食い違う場合は
  新規登録で上書きせず失敗させるのが安全側の設計。

### エラー

例外 struct はコード（整数）と理由（文字列）を持つとされる。
参照できたコードの例: 0 内部エラー、1 不正な引数、
2 検証失敗、3 QR ログイン不許可、100 状態不正（QR 失効・順序違い）、
101 アプリアップグレード要求。網羅性と現行値は未確認。

### 公式 APK 15.21.3 抽出候補との照合

ローカルの抽出候補（analysis/、リポジトリ外）で確認できたこと:

- セカンダリログイン関連クラスが存在する:
  `secondarylogin` 配下の QrCodeVerificationRepository、
  SecondaryQrCodeLoginPermitServiceClient、
  `secondarydevicelogin` 配下の QrCodeServiceRepository、
  AuthServiceRepository、RegistrationAuthServiceClient、
  QrCodeLoginPermitNoticeServiceClient 等。
  （Permit 系はスマホ側＝許可する側の部品と推定され、
  セカンダリ側の手続きそのものではない。）
- メソッド名らしい文字列として `createSession`、
  `createQrCode`、`createQrCodeForSecure`、`createPinCode` が存在する。
- `checkQrCodeVerified`、`verifyCertificate`、
  `checkPinCodeVerified`、`qrCodeLoginV2ForSecure`、
  エンドポイント文字列 `/acct/lgn/sq/v1` も dex 文字列全体には
  存在する（2026-12-30 に全文字列集合で確認。抽出候補 JSON の
  バケット上限 5000 件には入っていなかった）。
- ネイティブライブラリ `libltsm.so`（約 7.1MB）と
  `liblegy.so` が存在する。libltsm は署名系と推定されるが、
  QR ログインのリクエストにその署名が要るかは未確認。
  デスクトップ種別ではネイティブ署名なしで成立している
  既存運用がある一方、Chrome 拡張系では LTSM（wasm）が
  鍵生成等に関与するという観測もあり、デバイス種別依存の可能性がある。

### フィールド番号の復元（dex クラス構造解析、2026-12-30）

公式 APK 15.21.3（classes12.dex）と現行版 26.20.0
（origin.apk、SHA-256
`6583a69f9c325e2ce07a8cb3f2e355c000a7669707fcbd1fe93b6043ea96b384`、
classes9.dex）の両方で、Thrift 生成 struct の静的初期化子に
埋め込まれた TField 定数（フィールド名・型 ID・フィールド番号）を
androguard で読み取り、対応表を復元した。struct 名は
toString 文字列から同定した。**両版で下表は完全に一致した**
（難読化されたクラス名のみ異なる）。型 ID は Apache Thrift の
標準値（BOOL=2、DOUBLE=4、I32=8、I64=10、STRING=11、STRUCT=12、
MAP=13）。

包み方（全メソッド共通）:

- 引数: `<method>_args` struct のフィールド 1 `request`（STRUCT）に
  リクエスト struct が入る。
- 応答: `<method>_result` struct のフィールド 0 `success`（STRUCT）に
  レスポンス struct、フィールド 1 `e`（STRUCT）に例外 struct が入る。

| struct | フィールド（番号: 名前 型） |
|---|---|
| CreateQrSessionRequest | （空） |
| CreateQrSessionResponse | 1: authSessionId STRING |
| CreateQrCodeRequest | 1: authSessionId STRING |
| CreateQrCodeForSecureResponse | 1: callbackUrl STRING、2: longPollingMaxCount I32、3: longPollingIntervalSec I32、4: nonce STRING |
| CheckQrCodeVerifiedRequest | 1: authSessionId STRING |
| CheckQrCodeVerifiedResponse | （空） |
| VerifyCertificateRequest | 1: authSessionId STRING、2: certificate STRING |
| VerifyCertificateResponse | （空） |
| CreatePinCodeRequest | 1: authSessionId STRING |
| CreatePinCodeResponse | 1: pinCode STRING |
| CheckPinCodeVerifiedRequest | 1: authSessionId STRING |
| CheckPinCodeVerifiedResponse | （空） |
| QrCodeLoginV2ForSecureRequest | 1: authSessionId STRING、2: systemName STRING、3: modelName STRING、4: autoLoginIsRequired BOOL、5: nonce STRING |
| QrCodeLoginV2Response | 1: certificate STRING、2: accessTokenV2 STRING、3: tokenV3IssueResult STRUCT、4: mid STRING、9: lastBindTimestamp I64、10: metaData MAP |
| TokenV3IssueResult | 1: accessToken STRING、2: refreshToken STRING、3: durationUntilRefreshInSec I64、4: refreshApiRetryPolicy STRUCT、5: loginSessionId STRING、6: tokenIssueTimeEpochSec I64 |
| RefreshApiRetryPolicy | 1: initialDelayInMillis I64、2: maxDelayInMillis I64、3: multiplier DOUBLE、4: jitterRate DOUBLE |
| SecondaryQrCodeException | 1: code I32（下記 enum）、2: alertMessage STRING |

- `metaData` は MAP 型で、読み取りコードから
  **map<string, string>** と確定した（キー・値とも STRING）。
  E2EE メタデータはこの map のエントリとして渡る形になる。
  キー名の集合は未確認。
- `nonce` は送受とも STRING 型。段階2の応答 nonce と
  段階7のリクエスト nonce が同名・同型であることは、
  「段階2の nonce をそのまま返す」説を支持するが、
  値の同一性自体は実接続まで未確認。
- QrCodeLoginV2Response のフィールド 5〜8 は欠番
  （旧フィールドの削除跡と推定）。
- エラーコード enum（両版一致）:
  0 INTERNAL_ERROR、1 ILLEGAL_ARGUMENT、2 VERIFICATION_FAILED、
  3 NOT_ALLOWED_QR_CODE_LOGIN、4 VERIFICATION_NOTICE_FAILED、
  5 RETRY_LATER、100 INVALID_CONTEXT、101 APP_UPGRADE_REQUIRED。

同じサービスに属すると思われる追加メソッドの struct も
復元できた（用途は未確認。スマホ側＝許可する側の手続きと推定）:

| struct | フィールド（番号: 名前 型） |
|---|---|
| VerifyQrCodeRequest | 1: authSessionId STRING、2: metaData MAP |
| VerifyQrCodeResponse | （空） |
| VerifyPinCodeRequest | 1: authSessionId STRING、2: pinCode STRING |
| VerifyPinCodeResponse | （空） |
| CancelPinCodeRequest | 1: authSessionId STRING |
| CancelPinCodeResponse | （空） |
| GetLoginActorContextRequest | 1: authSessionId STRING |
| GetLoginActorContextResponse | 1: appType STRING、2: accessLocation STRING |

なお 26.20.0 には GetLoginActorContext の別バリアント
（1: sessionId、応答 1: applicationType / 2: ipAddress /
3: location）も存在した。別サービスの同名 struct と推定され、
QR ログイン側がどちらかは未確認。

復元方法の詳細: メソッド名文字列（createQrCodeForSecure 等）を
参照するラムダクラスから args/result struct を特定し、
静的初期化子中の TField コンストラクタ
（名前, 型 ID, 番号）呼び出しをレジスタ追跡で読み取った。
解析スクリプトはローカルの analysis/ 配下（リポジトリ外）。
生成コード・IDL の持ち込みはしていない。記録したのは
フィールド名・番号・型という事実のみ。

## 出典・provenance

- 観測方法: 既存実装・公開解析記事の「仕組み」参照（コード非コピー）、
  公式 APK 静的抽出候補との照合。実接続・動的観測は未実施。
- 対象アプリ・バージョン:
  - 公式 APK 15.21.3（抽出候補。現行 26.20 系より古い）
  - 公開解析記事は Android APK 14 系が対象と明記
  - 既存実装の公開情報は現行版向け（ForSecure 必須の記述）
- 観測日: 2026-12-30
- 参照資料または内部記録:
  - LINEJS（evex-dev/linejs、MIT）の公開ドキュメントと
    リポジトリ公開情報（認証・デバイス種別・セッション保存の仕組み）
  - QR ログイン手順を解析した公開記事（tsubaki.dev、
    Android APK 静的解析＋パケット観測と明記）
  - Chrome 拡張系 API の公開エンドポイント資料（OkLine）
  - `spec/02-apk-analysis-15.21.3.md` とローカル抽出候補
  - DESIGN.md §2、§4.1

## 確信度

| 項目 | 確信度 | 根拠・残る不確実性 |
|---|---|---|
| 7段階の手続き順序 | 推定 | 複数出典で一致。実接続未検証 |
| ForSecure が現行必須、旧方式は失効 | 推定 | 既存実装の公開情報。サーバー挙動は未観測 |
| エンドポイントのパス2種 | 推定 | 公開解析記事。APK 抽出では未確認 |
| ホスト名（legy-jp / legy） | 未確認 | 出典で食い違う。地域依存の可能性 |
| ヘッダーの集合と正確な値 | 未確認 | 候補のみ。必須・任意の別も不明 |
| デバイス種別の候補一覧 | 推定 | 既存実装の公開情報 |
| DESKTOPWIN で受け付けられるバージョン文字列 | 未確認 | 実接続で確認が必要 |
| QR への secret / e2eeVersion=1 付与 | 推定 | 複数出典で一致。符号化形式（base64 の種類）は未確認 |
| verifyCertificate が状態遷移として必須 | 推定 | 二次資料のみ |
| 証明書で PIN 省略 | 推定 | 複数出典で一致 |
| 段階7の nonce の型 | 確定 | 送受とも STRING（両 APK で復元）。値が段階2の nonce と同一かは未確認 |
| ログイン結果の要素（証明書・トークン・mid） | 推定 | 複数出典で一致 |
| metaData の型・フィールド番号 | 確定 | フィールド10、map<string,string>（両 APK で復元）。キー名の集合は未確認 |
| E2EE 鍵チェーンの復号手順 | 未確認 | 古い出典のみ。M3 で確定 |
| エラーコード表 | 確定 | enum 定数を両 APK で復元（0〜5、100、101） |
| libltsm 署名の要否 | 未確認 | デバイス種別依存の可能性 |
| APK 15.21.3 のクラス・文字列の存在 | 確定 | 抽出候補で直接確認（この APK について） |
| 現行版 26.20.0 との差分（QR ログイン struct） | 確定 | フィールド表・エラー enum が 15.21.3 と完全一致（2026-12-30 照合） |
| リクエスト/レスポンス struct のフィールド番号 | 確定 | TField 定数を両 APK で復元（本書の表） |

## 自前実装での再現メモ

- 状態機械として実装する。各段階は「呼び出し → 結果で遷移」を
  明示し、QR 失効・状態エラー時はセッションを作り直す。
- ロングポーリングは応答の最大回数・間隔を上限とし、
  クライアント側タイムアウトは x-lst より長く取る。
  再試行はポーリング系（冪等な確認呼び出し）に限る。
- 利用者への通知はコールバック2種に寄せる:
  QR URL の提示、PIN の提示。QR 画像化は利用者側。
- QR 用の鍵ペアは試行ごとに生成し、秘密鍵はメモリ内のみ。
  失敗・失効時は破棄する。
- 証明書・トークン・鍵チェーンの保存はセッション保存アダプタ経由。
  ログには段階名とエラーコードだけ出し、値そのものは出さない。
- デバイス種別とバージョンは設定として外に出し、
  サーバー側の締め付けに追従できるようにする。
- フィールド番号は実装前にクラス構造解析か実接続の
  匿名化ベクタで確定させ、本書の推定のまま固定しない。

## 検証テスト

- 目的: 本書の推定を実接続で確定に上げる。
- 方法・合成データ:
  - 単体: Thrift メッセージ枠と各リクエスト struct の
    エンコード／デコードを合成ベクタで検証（spec/01 のコーデック使用）。
  - 結合（サブ垢のみ）:
    1. QR 提示 → スマホで読取 → PIN 確認 → ログイン完了し、
       プロフィール取得ができること。
    2. 証明書を保存した2回目ログインで PIN が省略できること。
    3. QR を放置して失効させ、再発行で復旧できること。
    4. PIN を誤入力・放置した場合に安全に失敗すること。
    5. E2EE メタデータが返り、鍵チェーン復号と
       サーバー登録鍵との一致検証ができること（M3 と連携）。
    6. リフレッシュトークンでアクセストークンを更新できること。
    7. デバイス種別・バージョンの組み合わせを変えた場合の
       受付可否（DESKTOPWIN を第一候補に最小限）。
  - 記録: 各段階の成否、エラーコード、所要時間だけを残し、
    トークン・鍵・個人情報は記録しない。
- 合格条件: 上記1〜2がサブ垢＋公式アプリ実機で確認でき、
  未確認項目のうち実装に必須なもの（ホスト、ヘッダー、
  バージョン文字列、nonce、metaData）が確定に更新されていること。
- 関連テストまたは記録へのリンク: DESIGN.md §5 M1、spec/01、spec/02。

## 実測確認（2026-12-30、サブアカウント「マジの予備」、ANDROIDSECONDARY）

- ロングポーリングのヘッダーは `x-lst: <ms>` + **`x-line-access: <authSessionId>`**（x-line-session-id では403）。
- stage 7 の nonce は createQrCodeForSecure 応答 field 4 の文字列（32文字）をそのまま返す。PINをnonceに入れると code=1、base64再符号化でも通らない。
- 接続先は `legy.line-apps.com`、ヘッダーに `x-lpv: 1` と `accept: application/x-thrift`、端末プロファイル ANDROIDSECONDARY / 26.6.2 / Android OS / 16 で stage 7 が成功（legy-jp + x-lpv無し + Android/14 では code=4 NOT_ALLOWED_QR_CODE_LOGIN。どの要素が決め手かは未分離）。
- ログイン後 getProfile（/S4）と getChats（/SYNC4 経由含む）が成功し、チャット2件取得。M1・M2の実機検証完了。
