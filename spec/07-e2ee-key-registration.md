# E2EE 鍵登録・鍵バックアップ／端末移行

状態: ドラフト（2026-12-30）。APK 静的解析＋サブ垢読み取り系実測。
登録系（書き込み）は未試行。本番 Bot 垢では絶対に試さない。

背景: LINEJS が生成したグループ鍵は公式アプリで「復元中にエラー」に
なる。鍵データ構造・ラッピング計算は公式と一致（Phase 1 確定）。
本命仮説は「公式アプリは鍵作成のたびに E2EE 鍵バックアップを
再登録するが LINEJS は行わないため、作成者 keyId がバックアップに
含まれず公式アプリが復元を拒否する」。本書はその検証に必要な
メソッド・フィールド表と、実測で判明したサービス配置を記録する。

## 最重要の実測結果（2026-12-30、サブ垢「マジの予備」読み取りのみ）

- **鍵バックアップ系サービスは `/S4`（TalkService）ではなく
  `/EKBS4`**。旧調査の `Invalid method name` はパス違いが原因。
  APK 26.20.0 classes7.dex に `/EKBS4` 文字列があり、バックアップ
  クライアント（難読化 `sm3/*`）が参照する。
  - `/S4` getE2EEKeyBackupInfo → `Invalid method name`（再現）
  - `/EKBS4` getE2EEKeyBackupInfo → **成功**。応答は
    missingKeyIds（空集合）のみで、blobHeaderHash / blobPayloadHash /
    start・endTimeMillis は欠落。例外（NO_BACKUP 等）は返らなかった。
    「バックアップ有り・不足鍵なし」の表現か、別状態かは未確定。
  - `/EKBS4` getE2EEKeyBackupCertificates → **成功**。
    urlHashList は list<string>、要素1件（116文字。値は記録しない）。
  - `/EKBS4` getKeyBackupCertificatesV2 → `unknown method`。
    V2 証明書系は別サービス／未提供と推定。
  - `/EKBS4` getLifetimeKeyBackupPayloadDataList /
    validateLifetimeKeyBackup → `unknown method`。
    Lifetime 系も別パス（`/PBK4` でも Invalid method name で否定）。
    パスは未特定。
- TalkService 側（`/S4`）読み取り:
  - negotiateE2EEPublicKey（自 mid）→ 成功。publicKey
    version=1、keyId=6146369、keyData 32バイト、createdTime=0、
    specVersion=2、allowedTypes は集合（要素値はコーデック側で
    未復元）。
  - getE2EEPublicKey（自 mid、keyVersion=1、keyId=6146369）→
    成功、同内容。
- 試行は読み取り系のみ。登録・バックアップ作成・削除・復元は
  一切呼んでいない。プローブはローカル
  `analysis/live/e2ee-probe.mjs`（秘密セッション使用、リポジトリ外）。

## メソッド実在表（APK 26.20.0 classes14.dex、15.21.3 と一致）

args/result struct の有無で確認。両版で対象 struct は完全一致
（26.20.0 側 classes14.dex、15.21.3 側は classes.dex/4/10 に分散）。

### TalkService 系（`/S4` と推定。negotiate/getPublicKey は実測確定）

| メソッド | args | result |
|---|---|---|
| registerE2EEPublicKey | 1: reqSeq I32、2: publicKey STRUCT | 0: success E2EEPublicKey、1: e TalkException |
| registerE2EEPublicKeyV2 | 1: request STRUCT（下記） | 0: success RegisterE2EEPublicKeyV2Response、1: e |
| getE2EEPublicKey | 2: mid STRING、3: keyVersion I32、4: keyId I32 | 0: success E2EEPublicKey、1: e |
| negotiateE2EEPublicKey | 2: mid STRING | 0: success E2EENegotiationResult、1: e |
| getLastE2EEPublicKeys | 2: chatMid STRING | 0: success MAP、1: e |
| registerE2EEGroupKey | 2: keyVersion I32、3: chatMid STRING、4: members LIST、5: keyIds LIST、6: encryptedSharedKeys LIST | 0: success E2EEGroupSharedKey、1: e |
| getE2EEGroupSharedKey | 2: keyVersion I32、3: chatMid STRING、4: groupKeyId I32 | 0: success E2EEGroupSharedKey、1: e |
| getLastE2EEGroupSharedKey | 2: keyVersion I32、3: chatMid STRING | 0: success E2EEGroupSharedKey、1: e |
| confirmE2EELogin | 1: verifier STRING、2: deviceSecret STRING(binary) | 0: success STRING、1: e |
| respondE2EELoginRequest | 1: verifier STRING、2: publicKey STRUCT、3: encryptedKeyChain STRING(binary)、4: hashKeyChain STRING(binary)、5: errorCode I32 | 1: e のみ（void） |
| respondE2EEKeyExchange | 1: reqSeq I32、2: encryptedKeyChain、3: hashKeyChain | 1: e のみ |
| verifyQrcodeWithE2EE | 2: verifier STRING、3: pinCode STRING、4: errorCode I32、5: publicKey STRUCT、6: encryptedKeyChain、7: hashKeyChain | 0: success STRING、1: e |

注: フィールド1が欠けた args（getE2EEPublicKey 等）は、旧 seq 用
フィールドが削除された形と推定。ワイヤ上は表の番号で送る
（negotiate/getPublicKey は実測で成功）。

### 鍵バックアップ系（`/EKBS4`。info/certificates は実測確定）

全て args は 2: request STRUCT、result は 0: success、1: e
（E2EEKeyBackupException）。

| メソッド | request | response |
|---|---|---|
| getE2EEKeyBackupInfo | （空） | 1: blobHeaderHash binary、2: blobPayloadHash binary、3: missingKeyIds SET<i32>、4: startTimeMillis I64、5: endTimeMillis I64 |
| getE2EEKeyBackupCertificates | （空） | 1: urlHashList LIST<string>（実測） |
| getKeyBackupCertificatesV2 | （空） | 1: urlHashList LIST。**EKBS4 では unknown method（実測）** |
| createE2EEKeyBackupEnforced | 1: blobHeader binary、2: blobPayload binary、3: reason I32（enum 下記） | （空） |
| restoreE2EEKeyBackup | 1: restoreClaim binary | 1: recoveryKey binary、2: blobPayload binary |
| deleteE2EEKeyBackup | （空） | （空） |

### Lifetime 鍵バックアップ系（パス未特定。EKBS4/PBK4 は否定済み）

args/result の包み方は上と同じ（2: request、0/1）。

| メソッド | request | response |
|---|---|---|
| createLifetimeKeyBackup | 1: blobHeader binary、2: payloadDataList LIST | （空） |
| addLifetimeKeyBackupPayloadDataList | 1: payloadDataList LIST | 1: failedPayloads LIST |
| getLifetimeKeyBackupPayloadDataList | 1: metadataList LIST | 1: payloadDataList LIST、2: failedPayloads LIST |
| updateLifetimeKeyBackupHeader | 1: blobHeader binary | （空） |
| restoreLifetimeKeyBackupHeader | 1: restoreClaim binary | 1: recoveryKey binary |
| validateLifetimeKeyBackup | 1: masterKeyTimestamp I64、2: blobHeaderHash binary、3: metadataList LIST | 1: missingMetadataList LIST |

LifetimePayloadData: 1: metadata STRUCT、2: blobPayload binary。
metadata は union: 1: e2ee STRUCT、2: singleValue STRUCT
（内側 struct の型・フィールドは未復元）。
LifetimeBackupFailedPayload: 1: metadata STRUCT、
2: errorCode I32（E2EEKeyBackupException code enum と推定）。

### 端末移行（QR マイグレーション、classes9.dex）

args は 1: request STRUCT、result は 0: success、1: e。

| メソッド | request | response |
|---|---|---|
| checkIfEncryptedE2EEKeyReceived | 1: sessionId STRING、2: secureChannelData STRUCT | 1: nonce STRING、2: encryptedSecureChannelPayload STRUCT、3: userProfile STRUCT、4: appTypeDifferentFromPrevDevice BOOL、5: e2eeKeyBackupServiceConfig BOOL |
| sendEncryptedE2EEKey | 1: sessionId STRING ほか（未復元） | （空）。例外は 1: pqme、2: tae の2種 |

関連（JustInCase バックアップ、classes9.dex）:
getJustInCaseBackupContext（request 1: sessionId →
response 1: e2eeKeyBackupPeriod I32、
2: appTypeChangedFromPrevDevice BOOL）、
getAvailableBackupMethods（1: sessionId →
1: availableBackupMethods SET）、checkInitialBackupState、
abortInitialBackup。移行セッション前提と推定し、通常セッション
での可否は未確認。

## 主要 struct

E2EEPublicKey: 1: version I32、2: keyId I32、4: keyData binary、
5: createdTime I64。（3 は欠番）

E2EEKey: 1: version I32、2: keyId I32、4: publicKey binary、
5: privateKey binary、6: createdTime I64。

E2EEKeyChain: 1: keychain LIST（要素 E2EEKey と推定）。

E2EENegotiationResult: 1: allowedTypes SET、2: publicKey STRUCT、
3: specVersion I32。

E2EEGroupSharedKey: 1: keyVersion I32、2: groupKeyId I32、
3: creator STRING、4: creatorKeyId I32、5: receiver STRING、
6: receiverKeyId I32、7: encryptedSharedKey binary、
8: allowedTypes SET、9: specVersion I32。

RegisterE2EEPublicKeyV2Request: 1: reqSeq I32、
2: publicKey STRUCT、3: blobPayload binary。
RegisterE2EEPublicKeyV2Response: 1: publicKey STRUCT、
2: isMasterKeyConflict BOOL。
→ V2 登録は「公開鍵＋バックアップ blobPayload」を同時登録する形。
blob の生成規則（PIN/電話番号由来とされる鍵で暗号化）は未解明。
isMasterKeyConflict は Lifetime/master key 系との競合通知と推定。

E2EEKeyBackupException: 1: code I32、2: reason STRING、
3: parameterMap MAP。code enum:
0 ILLEGAL_ARGUMENT、1 AUTHENTICATION_FAILED、2 INTERNAL_ERROR、
3 RESTORE_KEY_FIRST、4 NO_BACKUP、6 INVALID_PIN、
7 PERMANENTLY_LOCKED、8 INVALID_PASSWORD、9 MASTER_KEY_CONFLICT、
10 KEY_BACKUP_HEADER_MISMATCH。（5 は欠番）

createE2EEKeyBackupEnforced の reason enum:
0 UNKNOWN、1 BACKGROUND_NEW_KEY_CREATED、
2 BACKGROUND_PERIODICAL_VERIFICATION、
3 FOREGROUND_NEW_PIN_REGISTERED、4 FOREGROUND_VERIFICATION。
→ **公式アプリは新鍵作成時（BACKGROUND_NEW_KEY_CREATED）に
バックアップを再作成する**ことが enum 名から裏付けられる。
本命仮説と整合。

TalkException code enum（130値）も復元済み。E2EE 関連:
81 E2EE_INVALID_PROTOCOL、82 E2EE_RETRY_ENCRYPT、
83 E2EE_UPDATE_SENDER_KEY、84 E2EE_UPDATE_RECEIVER_KEY、
85 E2EE_INVALID_ARGUMENT、86 E2EE_INVALID_VERSION、
87 E2EE_SENDER_DISABLED、88 E2EE_RECEIVER_DISABLED、
89 E2EE_SENDER_NOT_ALLOWED、90 E2EE_RECEIVER_NOT_ALLOWED、
91 E2EE_RESEND_FAIL、92 E2EE_RESEND_OK、
94 E2EE_UPDATE_PRIMARY_DEVICE、97 E2EE_PRIMARY_NOT_SUPPORT、
98 E2EE_RETRY_PLAIN、99 E2EE_RECREATE_GROUP_KEY、
100 E2EE_GROUP_TOO_MANY_MEMBERS。

## 存在しない／確認できなかったもの

- 旧 LINEJS IDL のバックアップ API 名で `/S4` を叩く経路は
  サーバーに無い（Invalid method name、実測）。ただしメソッド
  自体は現行 APK に実在し、`/EKBS4` で生きている。
- getKeyBackupCertificatesV2 の提供パスは未特定（EKBS4 否定）。
- Lifetime 系の提供パスは未特定（EKBS4・PBK4 否定）。
  APK 内の短縮パス候補（/ACS4、/PFS4、/SCHD4、/US4 等）との
  対応は未解析。クライアントクラス（classes7.dex
  E2eeLifetimeKeyBackupServiceClient）の参照先解析が次手。
- blobHeader / blobPayload / restoreClaim / recoveryKey の
  内部形式（SecureBackup ライブラリ、証明書チェーン検証）は
  未解明。getE2EEKeyBackupCertificates の urlHashList は
  その検証用証明書の取得口と推定。

## 次実験の最小手順（サブ垢のみ、本番 Bot 厳禁）

前提の未解明点が残るため、登録系はまだ試さない。順序:

1. Lifetime 系パスの特定（APK 静的解析のみ、実機不要）。
   classes7.dex の Lifetime クライアントが参照するパス定数を追う。
2. サブ垢で getE2EEKeyBackupInfo の応答解釈を確定させる:
   公式アプリでサブ垢の鍵バックアップ状態（PIN 設定有無）を
   確認し、missingKeyIds のみ返る状態と対応付ける。
3. blob 形式の解明: SecureBackupUtils（native）周辺と
   E2eeKeyBackupData(header=…) の生成コードを静的解析し、
   blobHeader/blobPayload の暗号化鍵導出（PIN 由来か、
   deviceSecret 由来か）を特定する。
4. ここまで揃って初めて、サブ垢で createE2EEKeyBackupEnforced
   （reason=BACKGROUND_NEW_KEY_CREATED）を1回試し、続けて
   その垢が作成したグループ鍵が公式アプリで読めるか判定する。
   失敗時の影響はサブ垢のバックアップ上書きに限定されることを
   手順3で確認できてから実施する。
5. registerE2EEPublicKeyV2 は blobPayload 生成が解明できるまで
   サブ垢でも試さない（鍵ペア無効化リスク）。

## LINEJS フォーク（linejs-improved）への組み込み方針

- まず読み取り系を正式化する: `/EKBS4` への
  getE2EEKeyBackupInfo / getE2EEKeyBackupCertificates を
  TalkService と別サービスとして追加し、「自垢のバックアップに
  自 keyId が含まれているか（missingKeyIds）」を診断 API として
  公開する。これだけでも「Bot 鍵が読めない」問題の切り分けが
  ライブラリ利用者に可能になる。
- グループ鍵作成フローに、鍵作成直後のバックアップ再登録
  （createE2EEKeyBackupEnforced、reason=
  BACKGROUND_NEW_KEY_CREATED）を組み込むのが本命修正。
  ただし blob 生成規則の解明（上記手順3）が前提条件。
  解明前は自動実行せず、未対応である旨を警告する。
- registerE2EEPublicKey（V1、現行 LINEJS 方式）は維持。
  V2 への移行は blob 解明後、サブ垢検証を経てから。
  keyVersion 2 登録はサーバー拒否（E2EE_INVALID_VERSION）で
  終了済みのため触らない。
- フォールバックとして現行運用（公式アカウント追加による
  平文化、鍵作成者チェック、鍵直し手順）をライブラリ機能として
  正式化する方針は、バックアップ再登録が成立しても残す。

## 出典・provenance

- 観測方法: 静的解析（androguard で TField / enum 定数を読み取り。
  struct 名は toString 文字列から同定）＋サブ垢セッションでの
  読み取り系 RPC 実測（2026-12-30）。
- 対象アプリ・バージョン: LINE Android 26.20.0
  （base-26.20.0.apk、classes14/9/7/13.dex 主）、15.21.3 照合。
- 生成コード・IDL の持ち込みなし。記録は事実のみ。
  秘密情報（トークン、鍵、証明書 URL）は記録していない。

## 確信度

| 項目 | 確信度 | 根拠・残る不確実性 |
|---|---|---|
| メソッドの実在／不在 | 確定 | args struct 有無を両版で確認 |
| フィールド番号・名前・型 | 確定 | TField 定数を両 APK で復元 |
| enum の名前→値 | 確定 | clinit 定数を復元 |
| バックアップ系パス `/EKBS4` | 確定 | サブ垢実測で info/certificates 成功 |
| Talk 系 E2EE パス `/S4` | 確定（一部） | negotiate/getPublicKey 実測成功。他は推定 |
| Lifetime 系・V2 証明書系パス | 未確認 | EKBS4/PBK4 否定のみ |
| blob 内部形式・鍵導出 | 未確認 | native SecureBackup 未解析 |
| 「新鍵作成時にバックアップ再登録」 | 推定 | reason enum 名と仮説の整合。実挙動未観測 |
| missingKeyIds のみ応答の意味 | 未確認 | 公式アプリ側状態との対応付け待ち |
