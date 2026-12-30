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

## 追補（2026-12-30 深夜）: blob 内部形式と Lifetime パス

APK 15.21.3 の Java 層（クラス名が読める版）と 26.20.0 の
`libsbclib.so`（シンボル未 strip、arm64）を静的解析し、さらに
サブ垢で読み取り系のみ追加実測した。書き込み系は未試行。
本番 Bot 垢では何も試していない。

### 追加実測（サブ垢、読み取りのみ）

- Lifetime 系パスは **`/LKBS4`**。APK 内の短縮パス候補から
  特定し、サブ垢で確認した。
  - `/LKBS4` validateLifetimeKeyBackup
    （masterKeyTimestamp=0、blobHeaderHash=空、metadataList=空）
    → E2EEKeyBackupException code=4（NO_BACKUP）、
    reason は "no backup"。サブ垢に Lifetime バックアップが
    無いか、不一致が NO_BACKUP に丸められる。
  - `/LKBS4` getLifetimeKeyBackupPayloadDataList
    （metadataList=空）→ 成功、payloadDataList / failedPayloads
    とも空リスト。
  - getKeyBackupCertificatesV2 は `/LKBS4` でも
    `unknown method`（`/EKBS4` でも unknown、既報）。
    V2 証明書取得は現行サーバーでは別経路か未提供。
- `/EKBS4` getE2EEKeyBackupInfo は再測でも missingKeyIds
  （空集合）のみ。getE2EEKeyBackupCertificates は
  urlHashList 1件・116文字・スラッシュ無し・英数字と
  アンダースコアのみ（値は記録しない）。
- サブ垢セッションには E2EE 秘密鍵が保存されていない
  （storage のキー構造のみ確認）。keyId 6146369 は公式アプリ
  側の鍵であり、ここから実鍵入りバックアップは作れない。
  捏造した鍵リストで createE2EEKeyBackupEnforced を呼ぶと
  既存バックアップを上書きしうるため実行していない。

### 共通部品（libsbclib）

- 全 blob は標準 MessagePack。暗号は AES-128-GCM
  （tag 16B 末尾付加）と AES-128-CTR、鍵導出は HKDF と
  Argon2id、鍵交換は P-256 ECDH（共有秘密は X 座標 32B）、
  ハッシュは SHA-256。HKDF の MD 種別は、埋め込み mbedtls の
  テーブル（出力32B／ブロック64B、SHA-256 IV 定数）から
  SHA-256 と確定した。
- Argon2id は全用途共通で出力16B、salt=mid、
  t=4、m=131072 KiB、lanes=4、version 0x13。
  用途ごとに associated data が変わる。
- SGX 公開鍵へのラップ（key_wrapping）:
  一時 P-256 鍵ペアを生成し、証明書公開鍵ごとに
  ECDH → HKDF（salt なし、info は文脈文字列）で
  key16+iv16 を導出 → AES-128-CTR で平文を暗号化。
  MessagePack 形は `[bin64 証明書公開鍵, bin 暗号文]`。
  一時公開鍵は header / claim 本体に別途入る。
- 証明書取得: getE2EEKeyBackupCertificates の urlHashList の
  各要素を CDN_OBS ベース URL のパスセグメントとして GET し、
  X.509 証明書としてキャッシュする（Java 層で確認）。
  native 側は埋め込み CA（release/beta）で検証して EC 公開鍵を
  取り出す。証明書チェーン検証の再実装は未了であり、
  実装側は「信頼できる SGX 公開鍵／証明書を呼び出し側が渡す」
  前提に留める。

### v1 blob（createE2EEKeyBackupEnforced 用）

- pinHash16 = Argon2id(PIN/passcode, salt=mid, AD="ARGON2_PIN")。
- payload: seed16 は乱数。
  - 鍵要素 metadata: LetterSealingKey `[1, keyId]`、
    BackupPin `[2]`、MasterKey `[3, timestamp]`。
    暗号化側要素は順に bin(秘密鍵)、str(PIN)、bin(master key)。
  - metadataPacked = msgpack([metadata...])（平文。
    サーバーが keyId を読めることが missingKeyIds の根拠）。
  - HKDF(ikm=seed, salt なし, info="BACKUP_SEED") →
    key16+nonce12。AES-128-GCM、AD=metadataPacked、
    平文=msgpack([要素...])、ct||tag。
  - payload = msgpack([1, [metadata...], bin(ct||tag)])。
- header: HKDF(ikm=pinHash, salt=mid, info="BACKUP_PIN") →
  key16+nonce12。shared32 = AES-128-GCM
  （AD=BE64(timestamp)||SHA256(payload)、平文=seed16）の
  ct16||tag16。shared32 を各 SGX 公開鍵へ
  info="BACKUP_SHARED" でラップ。
  header = msgpack([2, timestamp, bin64 一時公開鍵,
  [key_wrapping...], bin32 SHA256(payload)])。
- headerHash / payloadHash は単なる SHA256。
- 公式アプリはローカル全 E2EE 鍵を LetterSealingKey 化し、
  証明書取得・検証のうえ上記 blob を
  CreateE2EEKeyBackupEnforcedRequest(header, payload, reason)
  で送る（Java 層 E2eeKeyDataManager で確認）。
  新鍵作成時は reason=BACKGROUND_NEW_KEY_CREATED。

### v1 復元・移行

- RestoreClaim: seed16 乱数をローカル保持し、SGX へ
  info="CLAIM_SHARED" でラップ。末尾32B =
  AES-128-GCM（HKDF(ikm=seed, salt=mid, info="CLAIM_SEED") の
  key/nonce、AD=BE64(timestamp)、平文=pinHash16）の ct||tag。
  claim は header と同形
  `[2, timestamp, bin64 一時公開鍵, [key_wrapping...], bin32]`。
- recoveryKey = msgpack([1, bin16])。HKDF(ikm=claim seed,
  salt なし, info="RESTORE_SEED") → key16+iv16、
  AES-128-CTR で復号すると payload seed が得られ、
  payload を復号できる。
- 端末移行（migration）blob は同じ payload 構成で、
  入力 seed から HKDF(info="RESTORE_SEED") で payload seed を
  CTR 暗号化した recoveryKey を対で返す。
  registerE2EEPublicKeyV2 用ではない。

### Lifetime v2/v3（/LKBS4）

- SecretFactor: password（type=1）は
  Argon2id(password, salt=mid, AD="V2_ARGON2_PASSWORD")、
  recovery code（type=2）は AD="V2_ARGON2_RECOVERY"。
  いずれも hash16。
- header v3: seed16 乱数を SGX へ info="V2_HEADER_SHARED" で
  ラップ。factor ごとに:
  - HKDF(ikm=factorHash, salt=mid, info="V2_HEADER_FACTOR") →
    key16+nonce12。
  - AD 117B = u16le(3)||mid33B||i64le(headerTimestamp)||
    i64le(masterKeyTimestamp)||一時公開鍵64B||u16le(factorType)。
    masterKey16 を AES-128-GCM 暗号化（ct||tag）。
  - HKDF(ikm=seed, salt=u64le(slot index), info="V2_HEADER_SLOT")
    → CTR key16+iv16 で上記をさらに暗号化。
  - slot = [factorType, bin(暗号文)]。
  - header = msgpack([3, bin33 mid, headerTimestamp,
    masterKeyTimestamp, bin64 一時公開鍵,
    [key_wrapping...], [slot...]])。

    2つの timestamp の順序は JNI 呼び出しからの推定であり、
    実サーバーでの検証は未了。
- payload v2: salt16 乱数。HKDF(ikm=masterKey, salt=salt16,
  info="V2_PAYLOAD_MASTER") → key16+nonce12。
  - type1（E2EE 鍵）: 平文は秘密鍵32B、AD =
    u16le(2)||u16le(1)||i64le(contentTimestamp)||
    i64le(masterKeyTimestamp)||公開鍵32B（52B）。
    payload = [2, 1, contentTimestamp, masterKeyTimestamp,
    bin16 salt, bin32 公開鍵, bin(ct||tag)]。
    秘密鍵から公開鍵を再計算して一致検証する。
  - type2（InitialFullSync 鍵）: 平文は ifsKey32B、AD は
    公開鍵なしの20B。payload = [2, 2, contentTimestamp,
    masterKeyTimestamp, bin16 salt, bin(ct||tag)]。

    timestamp 順序は header と同じく推定。
- RestoreClaim v3: seed16 を SGX へ info="V2_CLAIM_SHARED" で
  ラップ。HKDF(ikm=seed, salt=mid, info="V2_CLAIM_SEED") →
  key16+nonce12。AD 109B = u16le(3)||mid33B||
  i64le(timestamp)||一時公開鍵64B||u16le(factorType)。
  末尾32B = AES-GCM（平文=factorHash16）の ct||tag。
  claim = [3, bin33 mid, timestamp, bin64 一時公開鍵,
  [key_wrapping...], factorType, bin32]。
- recoveryKey v2 = [2, timestamp, bin32]。
  HKDF(ikm=claim seed, salt=mid, info="V2_RESTORE_SEED") →
  key16+nonce12、AD=u16le(2)||i64le(timestamp)、
  AES-GCM 復号で masterKey16 が得られる。
- LifetimePayloadData の metadata union は
  1: e2ee（e2eePublicKeyId i64）、
  2: singleValue（type enum、INITIAL_BACKUP_ENCRYPTION_KEY）。
  registerE2EEPublicKeyV2 の blobPayload はこの Lifetime
  payload と推定されるが、生成箇所の完全な特定と実証は未了。

### 残る不確実性・危険点

- Bot 垢に PIN/passcode が設定されているか不明。勝手な PIN で
  新規バックアップを作ると、公式アプリ復元時にその PIN を
  聞かれる／既存バックアップを上書きする危険がある。
  自動送信は、既存 PIN と信頼できる SGX 公開鍵と全登録鍵の
  秘密鍵が揃う場合のみ有効化し、既定は無効とする。
- グループ鍵 🔒 問題に対して v1 再登録と Lifetime 登録の
  どちらが効くかは未確定。公式アプリでの復元確認が必要。
- 証明書チェーン検証（埋め込み CA）と CDN_OBS 実 URL からの
  証明書取得は未実装。urlHash の値は秘密扱いのまま記録しない。
- ネイティブとの相互検証手段（qemu/ghidra 等）が無いため、
  実装の担保は生成側と復元側を独立に逆解析した仕様同士の
  往復整合に留まる。実サーバー受理は未検証。

## 出典・provenance

- 観測方法: 静的解析（androguard で TField / enum 定数を読み取り。
  struct 名は toString 文字列から同定）＋サブ垢セッションでの
  読み取り系 RPC 実測（2026-12-30）。
- 追補の観測方法: 15.21.3 Java 層のクラス解析＋26.20.0
  `libsbclib.so` の arm64 逆アセンブル（シンボル・文字列・
  定数から再構成）＋サブ垢読み取り系 RPC（`/LKBS4` 含む）。
  書き込み系 RPC は呼んでいない。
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
| Lifetime 系パス `/LKBS4` | 確定 | サブ垢実測で validate（NO_BACKUP）/ payload list 成功 |
| V2 証明書系パス | 未確認 | EKBS4/LKBS4 とも unknown method |
| blob 内部形式・鍵導出 | ほぼ確定 | libsbclib 逆アセンブルで再構成。Lifetime timestamp 順序は推定、実サーバー受理・公式アプリ復元は未検証 |
| 証明書取得・チェーン検証 | 一部確定 | CDN_OBS パス取得と埋め込み CA 検証の存在は確認。再実装・実 URL 取得は未了 |
| 「新鍵作成時にバックアップ再登録」 | 推定 | reason enum 名と仮説の整合。実挙動未観測 |
| missingKeyIds のみ応答の意味 | 未確認 | 公式アプリ側状態との対応付け待ち |

### 実装状況（2026-12-30）

- linejs-improved `e5c4cae` に実装・push 済み:
  v1/Lifetime blob codec（MessagePack、Argon2id、HKDF-SHA256、
  AES-GCM/CTR、P-256 SGX ラップ）、`/EKBS4`
  create/restore/delete と `/LKBS4` createLifetimeKeyBackup の
  wrapper、`registerE2EEKeyBackup()` /
  `getE2EEKeyBackupStatus()`、グループ鍵作成後の自動登録
  （opt-in、既定無効。既存 PIN と信頼できる SGX 公開鍵／証明書が
  必須で、登録済み全鍵の秘密鍵が揃わない場合は送信を拒否）。
- 検証: key_backup テスト6件、packages/linejs 全397テスト、
  typecheck、build が taniserver で成功。repo formatter
  （vp fmt / oxfmt）は taniserver 上で既存ファイルでも
  exit 132 で落ちるため未適用。
- 未検証: 実サーバーが生成 blob を受理するか、公式アプリで
  復元できるか。書き込み系 RPC はサブ垢でも呼んでいない。
  本番 Bot 垢では何も試していない。
