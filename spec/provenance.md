# Provenance log

仕様の出典、設計判断、検証状況を記録します。秘密情報、トークン、鍵、個人データは記録しません。

## 2026-12-30 — 設計判断

- **内容:** TypeScript / Node.js 20+ / ESMを前提とし、仕様書を先に作成してから自前実装する。作業名はTaniLine（仮称）。
- **出典:** `DESIGN.md` §1、§4、§10。設計書の記載を転記したプロジェクト判断であり、実装・実機検証済みの事実ではない。
- **確信度:** 確定（プロジェクトの設計判断として）。

## 2026-12-30 — 仕組み参照・コード非コピー方針

- **内容:** 既存実装等から通信の仕組みを調査することは認めるが、既存コード、近接した言い換え、生成型定義・IDL、コメント・文書・API命名は持ち込まない。公式アプリ側の観測による裏付けを目指し、完全クリーンルームとは称さない。
- **出典:** `DESIGN.md` §2。
- **確信度:** 確定（プロジェクト方針として）。

## 2026-12-30 — グループ通話の差分仮説

- **内容:** `DESIGN.md` §4.3に記録された2026-12-28調査の差分を、公式側の再観測まで未検証仮説として記録する。
  - 公式アプリはRTCPフィードバックを約200ms周期で送るという仮説。
  - 公式アプリは音声と並行してFEC冗長ストリーム（PT127）を送るという仮説。
  - 公式アプリには初期probeバーストがなく、約10秒周期のkeepaliveがあるという仮説。
  - 参加手続きの付随情報（表示名等）と動的パラメータ（ALI等）は未解明。
- **出典:** `DESIGN.md` §4.3（同書に記された2026-12-28調査）。このログでは生キャプチャ等を再確認していない。
- **確信度:** 未確認。公式アプリの観測で再検証し、観測方法・対象バージョン・日付を記録してから仕様に採用する。

## 2026-12-30 — Thrift Compact codec

- **内容:** `spec/01-thrift-compact.md` に基づくThrift Compact codecを `packages/core` に実装し、仕様ベクトルをすべて含む20件のテストが成功。
- **出典:** `spec/01-thrift-compact.md`。
- **確信度:** 公開仕様に対するcodecの正しさは確定。LINEサーバーの挙動は実接続まで未確認。

## 2026-12-30 — APK 解析開始（パイプライン試作）

- **内容:** DESIGN.md §3.4 の APK 解析パイプラインを追加し、`tools/apk-extract` を試作。公式ユニバーサル APK 15.21.3（SHA-256 は spec/02 参照）を解析対象として固定し、dex 文字列 464,312 件、thrift 関連クラス 4,947 件、ネイティブライブラリ 76 本を抽出。詳細は `spec/02-apk-analysis-15.21.3.md`。
- **出典:** 公式配布 APK の静的解析（抽出生データはローカルのみ、リポジトリ外）。
- **確信度:** 構成・件数は確定。現行版との差分は未確認。

## 2026-12-30 — QR ログイン仕様ドラフト

- **内容:** `spec/03-qr-login.md` を作成。ForSecure 方式の7段階手続き
  （createSession → createQrCodeForSecure → checkQrCodeVerified →
  verifyCertificate → createPinCode → checkPinCodeVerified →
  qrCodeLoginV2ForSecure）、エンドポイント2種、ヘッダー候補、
  デバイス種別、証明書による PIN 省略、E2EE 鍵チェーン受け取り、
  セッション保存要素を、項目ごとの確信度付きで記録した。
- **出典:** LINEJS（evex-dev/linejs）の公開ドキュメント等の
  「仕組み」参照（コード非コピー、DESIGN.md §2）、QR ログインの
  公開解析記事（Android APK 14 系対象）、Chrome 拡張系 API の
  公開資料、および公式 APK 15.21.3 抽出候補との照合
  （secondarylogin / secondarydevicelogin 配下クラスと
  createQrCodeForSecure 等の文字列存在を確認。
  checkQrCodeVerified 等は抽出候補で再現できず未確認）。
- **確信度:** 手続きの流れは推定。ホスト名、ヘッダーの正確な値、
  DESKTOPWIN のバージョン文字列、段階7の nonce の正体と型、
  metaData の型、E2EE 復号手順、libltsm 署名の要否、
  現行版 26.20 系との差分は未確認。サブ垢での実接続検証で確定させる。

## 2026-12-30 — QR ログイン struct フィールド番号の復元

- **内容:** 公式 APK 15.21.3（classes12.dex）と現行版 26.20.0
  （origin.apk、SHA-256 は spec/03 参照、classes9.dex）の dex
  クラス構造解析で、QR ログイン関連 Thrift struct の
  フィールド名・番号・型を復元し spec/03 に表として記録した。
  args はフィールド1 `request`、result はフィールド0 `success` /
  1 `e`。metaData はフィールド10の map<string,string>、
  nonce は送受とも STRING、エラーコード enum（0〜5、100、101）も
  復元。**両版で完全一致**を確認した。
- **出典:** 両 APK の静的解析（androguard で TField 定数を読み取り。
  解析スクリプトと抽出生データはローカルの analysis/ のみ）。
  生成コード・IDL の持ち込みなし。記録は事実のみ。
- **確信度:** フィールド表・型・エラー enum は確定（両 APK について）。
  nonce の値の同一性、metaData のキー名、追加メソッド
  （verifyQrCode 等）の用途は未確認。

## 2026-12-30 — TalkService フィールド表の復元

- **内容:** 公式 APK 26.20.0（origin.apk、classes14.dex）と
  15.21.3（classes4.dex）の dex クラス構造解析で、M2 に必要な
  TalkService メソッド（getProfile、sendMessage、sync、getChats、
  getAllChatMids）と主要 struct（Message、Profile、Chat、Contact、
  Operation 等）計23 struct のフィールド名・番号・型、関連 enum
  （OpType 155値、ContentType、MIDType、SyncReason 等）、
  LEGY エンドポイント設定（NORMAL /S4、LONG_POLLING /P5 等）を復元し
  spec/04 に記録した。fetchOps / getChat / getContacts / getContact は
  TalkService に存在せず、イベント受信は sync、連絡先は別サービスの
  getContactsV3 系であることを確認。両版の差分は追加のみ
  （Message.updatedTime、Contact.premiumBlocked / hiddenFromList）。
- **出典:** 両 APK の静的解析（androguard で TField / enum 定数を
  読み取り。解析スクリプトと生データはローカルの analysis/ のみ）。
  生成コード・IDL の持ち込みなし。記録は事実のみ。
- **確信度:** フィールド表・enum・エンドポイント定数は確定。
  コンテナ要素型の一部、メソッド→パスの対応付け、ホスト名、
  TalkException code enum、seq 採番は未確認。

## 2026-12-30 — AmeCall v0.1.0 の全体取り込み決定とレビュー

- **内容:** Tanishi のネッ友作ライブラリ AmeCall v0.1.0（MIT、
  著作権 黑蘿 アメジスト、zip 受領、`analysis/amecall/` へ展開）を
  静的読解のみ（実行なし）でレビューし、spec/06 に記録した。
  Tanishi の決定は当初「クレジット入れて一部取り込んでいい」、
  同日 20:33 に「まるごと取り込んじゃってもいい、認証系とか」へ
  拡大。よって認証・通信・通話・メディア・音声・Opus 全体を土台
  として取り込む前提。LINEJS 等ほかのライブラリにはこの許諾は
  及ばず、仕組み参照のみ・コード非コピーの方針は不変。
- **照合結果:** QR ログイン（ForSecure 7段階・パス・フィールド表）は
  spec/03 の APK 復元表とほぼ完全一致（nonce の型扱いのみ相違、
  PIN/nonce 両対応で吸収）。Talk 系スキーマは spec/04 と概ね一致
  するが Message のフィールド番号がずれており、取り込み時に
  spec/04 の表で修正必須。グループ通話は経路取得→Planet/Cassini
  参加（participate_req）→EAS2 40ms RTP/PT111 送信まで一式あるが、
  DESIGN.md §4.3 仮説のうち RTCP 約200ms フィードバック、PT127 FEC、
  参加付随情報は満たしておらず、keepalive は既定5秒（サーバー指示
  優先）。グループ送信問題の解決は未証明。
- **推奨:** AmeCall を土台に全体取り込みし、packages/core は畳む。
  spec/03・04 の APK 復元表を正として食い違いを修正。TS 化は
  実機検証後にモジュール単位。クレジットは NOTICE（著作権+MIT
  全文）、README、取り込みファイルのヘッダーに置く。
- **確信度:** 照合結果は静的読解で確定。実アカウントでのログイン・
  通話成立は未確認（作者自身が 0.1.0 未検証と明記）。実装・push は
  まだ行っていない。

## 2026-12-30 — 通話シグナリング フィールド表の復元

- **内容:** 公式 APK 26.20.0（origin.apk、classes14.dex）と
  15.21.3（classes4.dex）の dex クラス構造解析で、通話経路取得
  （acquireCallRoute / acquireGroupCallRoute / acquireOACallRoute /
  acquirePaidCallRoute / lookupPaidCall）、getGroupCall、
  inviteIntoGroupCall、kickoutFromGroupCall、通話 URL 系計14メソッドと
  CallRoute / GroupCallRoute / GroupCall / CallHost 等の struct、
  関連 enum（CallType、MediaType、Protocol、CallFlowType、
  PaidCallType 等）を復元し spec/05 に記録した。共通25 struct は
  両版完全一致。getCall / joinGroupCall / leaveGroupCall 等は
  存在せず、参加・退出はメディア層の手続きと推定。
  libandromeda.so（両版）の文字列から cassini participate の
  付随項目34種、ue_extra_info（display_name 等）、subscribe、
  strmSpec / fec_bypass、keepalive 設定キー、IBD probe、
  eas 系コーデック文字列、ALI が RTP 拡張である旨の文字列を確認。
  DESIGN.md §4.3 の RTCP 周期・FEC PT・keepalive 周期・probe 有無は
  文字列では裏付けできず未確認のまま。
- **出典:** 両 APK の静的解析（androguard で TField / enum 定数を
  読み取り、.so は印字可能文字列抽出。解析スクリプトと生データは
  ローカルの analysis/ のみ）。生成コード・IDL の持ち込みなし。
- **確信度:** フィールド表・enum・文字列の存在は確定（両 APK について）。
  メソッド→パスの対応付け、capabilities / fromEnvInfo の要素型、
  participate 項目の意味・必須性、§4.3 仮説は未確認。

## 2026-12-30 — E2EE 鍵登録・バックアップ フィールド表の復元と /EKBS4 実測

- **内容:** 公式 APK 26.20.0（classes14/9/7/13.dex）と 15.21.3 の
  dex 解析で、E2EE 鍵登録（registerE2EEPublicKey / V2、
  getE2EEPublicKey、negotiate、グループ鍵系、confirm/respond 系）、
  鍵バックアップ系（getE2EEKeyBackupInfo、証明書、
  createE2EEKeyBackupEnforced、restore、delete）、Lifetime 系、
  端末移行系（checkIfEncryptedE2EEKeyReceived、
  sendEncryptedE2EEKey）の args/result・主要 struct・enum
  （バックアップ例外 code、create reason、TalkException code）を
  復元し spec/07 に記録した。両版の対象 struct は完全一致。
  create reason に BACKGROUND_NEW_KEY_CREATED があり、
  「新鍵作成時にバックアップ再登録」仮説と整合。
- **実測:** サブ垢「マジの予備」セッションで読み取り系のみ試行。
  鍵バックアップ系は `/S4` では Invalid method name（旧調査の
  再現）、**`/EKBS4` で getE2EEKeyBackupInfo /
  getE2EEKeyBackupCertificates が成功**。getKeyBackupCertificatesV2
  と Lifetime 系は EKBS4 で unknown method（別パス未特定）。
  `/S4` negotiateE2EEPublicKey / getE2EEPublicKey 成功
  （version=1、specVersion=2）。登録・作成・削除・復元は未試行。
  本番 Bot 垢には一切触れていない。
- **出典:** 両 APK の静的解析（androguard、解析生データは
  ローカルの analysis/ のみ）とサブ垢読み取り RPC。
  生成コード・IDL の持ち込みなし。秘密情報は記録していない。
- **確信度:** フィールド表・enum・/EKBS4 の実在は確定。
  Lifetime/V2 証明書系パス、blob 内部形式・鍵導出、
  missingKeyIds のみ応答の意味は未確認。登録系の試行は
  blob 解明と影響範囲の確信が得られるまで行わない。
