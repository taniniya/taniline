# TalkService 主要メソッド（M2 メッセージ送受信）

## 観測事実

公式 APK 26.20.0（origin.apk）の dex クラス構造解析で、TalkService の
Thrift 生成 struct（classes14.dex の難読化パッケージ、メソッド171件）の
TField 定数（フィールド名・型 ID・フィールド番号）を読み取り、
15.21.3（classes4.dex）でも照合した。型 ID は Apache Thrift 標準値
（BOOL=2、BYTE=3、DOUBLE=4、I32=8、I64=10、STRING=11、STRUCT=12、
MAP=13、SET=14、LIST=15）。enum は I32 として送られる。

### メソッドの実在確認

| メソッド | 実在 | 備考 |
|---|---|---|
| getProfile | あり | TalkService 版は引数 syncReason のみ。別にプロフィール系サービスの getProfile（request.profileId）も存在 |
| sendMessage | あり | 引数 seq + message |
| fetchOps | **なし** | 文字列自体が両版に存在しない。イベント受信は sync |
| sync | あり | 引数 SyncRequest、応答は union 型 |
| getChats | あり | chatMids を渡して Chat 一覧取得 |
| getChat | **なし** | TalkService のメソッドとしては存在しない（文字列は他所にあり） |
| getAllChatMids | あり | member / invited の chatMid 集合 |
| getContacts / getContact | **なし** | TalkService には無い。連絡先は別サービスの getContactsV3 / getUserFriendIds / syncContactsV3 |

包み方: `<method>_args` に引数フィールドが直接並ぶ形と、
フィールド1 `request`（STRUCT）にリクエスト struct が入る形が混在する。
応答は `<method>_result` のフィールド0 `success`、フィールド1 `e`
（TalkException）が基本。連絡先系サービスは例外が複数
（1: re、2: sfe、3: te、4: ere 等）。

### getProfile

- args: 1: syncReason I32（SyncReason enum、下記）
- result: 0: success STRUCT（Profile）、1: e STRUCT（TalkException）

Profile:

| 番号 | 名前 | 型 |
|---|---|---|
| 1 | mid | STRING |
| 3 | userid | STRING |
| 10 | phone | STRING |
| 11 | email | STRING |
| 12 | regionCode | STRING |
| 20 | displayName | STRING |
| 21 | phoneticName | STRING |
| 22 | pictureStatus | STRING |
| 23 | thumbnailUrl | STRING |
| 24 | statusMessage | STRING |
| 31 | allowSearchByUserid | BOOL |
| 32 | allowSearchByEmail | BOOL |
| 33 | picturePath | STRING |
| 34 | musicProfile | STRING |
| 35 | videoProfile | STRING |
| 36 | statusMessageContentMetadata | MAP |
| 37 | avatarProfile | STRUCT |
| 38 | nftProfile | BOOL |
| 39 | pictureSource | I32（enum: 1 NFT、2 AVATAR、3 SNOW、4 ARCZ、5 FRENZ） |
| 40 | profileId | STRING |
| 41 | profileType | I32（enum: 1 DEFAULT、2 MULTI_PROFILE） |
| 42 | createdTimeMillis | I64 |

### sendMessage

- args: 1: seq I32、2: message STRUCT（Message）
- result: 0: success STRUCT（Message。サーバー確定後の姿と推定）、
  1: e STRUCT（TalkException）

Message:

| 番号 | 名前 | 型 |
|---|---|---|
| 1 | from | STRING |
| 2 | to | STRING |
| 3 | toType | I32（MIDType enum、下記） |
| 4 | id | STRING |
| 5 | createdTime | I64 |
| 6 | deliveredTime | I64 |
| 10 | text | STRING |
| 11 | location | STRUCT（Location） |
| 14 | hasContent | BOOL |
| 15 | contentType | I32（ContentType enum、下記） |
| 17 | contentPreview | STRING |
| 18 | contentMetadata | MAP（map<string,string> と推定） |
| 19 | sessionId | BYTE |
| 20 | chunks | LIST（要素は binary と推定。E2EE 分割送信） |
| 21 | relatedMessageId | STRING |
| 22 | messageRelationType | I32（enum: 0 FORWARD、1 AUTO_REPLY、2 SUBORDINATE、3 REPLY） |
| 23 | readCount | I32 |
| 24 | relatedMessageServiceCode | I32（enum: 0 UNKNOWN、1 TALK、2 SQUARE） |
| 25 | appExtensionType | I32（enum: 1 SIRI、2 GOOGLE_ASSISTANT、3 OS_SHARE） |
| 27 | reactions | LIST（要素 struct） |
| 28 | updatedTime | I64（26.20.0 で追加。15.21.3 には無い） |

Location: 1: title STRING、2: address STRING、3: latitude DOUBLE、
4: longitude DOUBLE、5: phone STRING、6: categoryId STRING、
7: provider I32、8: accuracy STRUCT、9: altitudeMeters DOUBLE。

ContentType enum: 0 NONE、1 IMAGE、2 VIDEO、3 AUDIO、4 HTML、5 PDF、
6 CALL、7 STICKER、8 PRESENCE、9 GIFT、10 GROUPBOARD、11 APPLINK、
12 LINK、13 CONTACT、14 FILE、15 LOCATION、16 POSTNOTIFICATION、
17 RICH、18 CHATEVENT、19 MUSIC、20 PAYMENT、21 EXTIMAGE、22 FLEX。

MIDType enum（toType）: 0 USER、1 ROOM、2 GROUP、3 SQUARE、
4 SQUARE_CHAT、5 SQUARE_MEMBER、6 BOT、7 SQUARE_THREAD。

### sync（イベント受信）

- args: 1: request STRUCT（SyncRequest）
- result: 0: success STRUCT（union）、1: e STRUCT（TalkException）
- union の中身: 1: operationResponse STRUCT（OperationResponse）、
  2: fullSyncResponse STRUCT（FullSyncResponse）、
  3: partialFullSyncResponse STRUCT（PartialFullSyncResponse）

SyncRequest: 1: lastRevision I64、2: count I32、
3: lastGlobalRevision I64、4: lastIndividualRevision I64、
5: fullSyncRequestReason I32（enum: 0 OTHER、1 INITIALIZATION、
2 PERIODIC_SYNC、3 MANUAL_SYNC、4 LOCAL_DB_CORRUPTED）、
6: lastPartialFullSyncs MAP。

OperationResponse: 1: operations LIST（要素 Operation。コピーコンストラクタで確認）、
2: hasMoreOps BOOL、3: globalEvents STRUCT（TGlobalEvents）、
4: individualEvents STRUCT（TIndividualEvents）。

TGlobalEvents: 1: events MAP、2: lastRevision I64。
TIndividualEvents: 1: events SET、2: lastRevision I64。
FullSyncResponse: 1: reasons SET、2: nextRevision I64。
PartialFullSyncResponse: 1: targetCategories MAP。

Operation:

| 番号 | 名前 | 型 |
|---|---|---|
| 1 | revision | I64 |
| 2 | createdTime | I64 |
| 3 | type | I32（OpType enum、下記） |
| 4 | reqSeq | I32 |
| 5 | checksum | STRING |
| 7 | status | I32（enum: 0 NORMAL、1 ALERT_DISABLED、2 ALWAYS） |
| 10 | param1 | STRING |
| 11 | param2 | STRING |
| 12 | param3 | STRING |
| 20 | message | STRUCT（Message） |

OpType enum は155値。M2 で重要なもの:
0 END_OF_OPERATION、1 UPDATE_PROFILE、4 ADD_CONTACT、25 SEND_MESSAGE、
26 RECEIVE_MESSAGE、27 SEND_MESSAGE_RECEIPT、28 RECEIVE_MESSAGE_RECEIPT、
40 SEND_CHAT_CHECKED、49 UPDATE_CONTACT、50 NOTIFIED_RECEIVED_CALL、
55 NOTIFIED_READ_MESSAGE、60 NOTIFIED_JOIN_CHAT、61 NOTIFIED_LEAVE_CHAT、
62 NOTIFIED_TYPING、64 DESTROY_MESSAGE、91 RECEIVE_READ_WATERMARK、
92 NOTIFIED_MESSAGE_DELIVERED、120 CREATE_CHAT、121 UPDATE_CHAT、
123 INVITE_INTO_CHAT、127 DELETE_SELF_FROM_CHAT、129 ACCEPT_CHAT_INVITATION、
132 DELETE_OTHER_FROM_CHAT、139 SEND_REACTION、140 NOTIFIED_SEND_REACTION、
158 EDIT_MESSAGE、159 NOTIFIED_EDIT_MESSAGE。
（全値は解析生データ側にあり、必要になった時点で本書へ追記する）

### getChats / getAllChatMids

- getChats args: 1: request STRUCT（GetChatsRequest）、
  2: syncReason I32
- GetChatsRequest: 1: chatMids LIST（要素 string と推定）、
  2: withMembers BOOL、3: withInvitees BOOL
- getChats result: 0: success STRUCT（GetChatsResponse）、1: e
- GetChatsResponse: 1: chats LIST（要素 Chat。コピーコンストラクタで確認）
- getAllChatMids args: 1: request STRUCT（GetAllChatMidsRequest）、
  2: syncReason I32
- GetAllChatMidsRequest: 1: withMemberChats BOOL、2: withInvitedChats BOOL
- GetAllChatMidsResponse: 1: memberChatMids SET、2: invitedChatMids SET
  （要素 string と推定）

Chat: 1: type I32（enum: 0 GROUP、1 ROOM、2 PEER）、2: chatMid STRING、
3: createdTime I64、4: notificationDisabled BOOL、
5: favoriteTimestamp I64、6: chatName STRING、7: picturePath STRING、
8: extra STRUCT（union: 1: groupExtra、2: peerExtra）。

### 連絡先（別サービス、classes11.dex）

- getContactsV3 args: 1: request STRUCT（GetContactsV3Request）
- GetContactsV3Request: 1: targetUsers LIST（要素 GetContactV3Target と推定）、
  2: syncReason I32、3: checkUserStatusStrictly BOOL
- GetContactV3Target: 1: targetUserMid STRING
- GetContactsV3Response: 1: responses LIST（要素 GetContactV3Response と推定）
- GetContactV3Response: 1: targetUserMid STRING、2: userType I32、
  3: targetProfileDetail STRUCT、4: friendDetail STRUCT、
  5: blockDetail STRUCT、6: recommendationDetail STRUCT、
  7: notificationSettingEntry STRUCT
- getUserFriendIds / syncContactsV3 も同サービスに存在
  （args は request struct 1個。SyncContactsV3Request:
  1: reqSeq I32、2: localContacts LIST）
- result の例外: 1: re、2: sfe、3: te（TalkException）、
  メソッドにより 4: ere が追加される

Contact struct（TalkService 側にも存在）:

| 番号 | 名前 | 型 |
|---|---|---|
| 1 | mid | STRING |
| 2 | createdTime | I64 |
| 10 | type | I32（enum: 0 MID、1 PHONE、2 EMAIL、3 USERID、4 PROXIMITY、5 GROUP、6 USER、7 QRCODE、8 PROMOTION_BOT、9 CONTACT_MESSAGE、10 FRIEND_REQUEST、11 BEACON、128 REPAIR、2305〜2309 外部SNS） |
| 11 | status | I32（enum: 0 UNSPECIFIED、1 FRIEND、2 FRIEND_BLOCKED、3 RECOMMEND、4 RECOMMEND_BLOCKED、5 DELETED、6 DELETED_BLOCKED） |
| 21 | relation | I32（enum: 0 ONEWAY、1 BOTH、2 NOT_REGISTERED） |
| 22 | displayName | STRING |
| 23 | phoneticName | STRING |
| 24 | pictureStatus | STRING |
| 25 | thumbnailUrl | STRING |
| 26 | statusMessage | STRING |
| 27 | displayNameOverridden | STRING |
| 28 | favoriteTime | I64 |
| 31 | capableVoiceCall | BOOL |
| 32 | capableVideoCall | BOOL |
| 33 | capableMyhome | BOOL |
| 34 | capableBuddy | BOOL |
| 35 | attributes | I32 |
| 36 | settings | I64 |
| 37 | picturePath | STRING |
| 38 | recommendParams | STRING |
| 39 | friendRequestStatus | I32（enum: 0 NONE、1 AVAILABLE、2 ALREADY_REQUESTED、3 UNAVAILABLE） |
| 40 | musicProfile | STRING |
| 42 | videoProfile | STRING |
| 43 | statusMessageContentMetadata | MAP |
| 44 | avatarProfile | STRUCT |
| 45 | friendRingtone | STRING |
| 46 | friendRingbackTone | STRING |
| 47 | nftProfile | BOOL |
| 48 | pictureSource | I32（Profile と同じ enum と推定） |
| 49 | profileId | STRING |
| 50 | premiumBlocked | BOOL（26.20.0 で追加） |
| 51 | hiddenFromList | BOOL（26.20.0 で追加） |

### 共通

- SyncReason enum: 0 UNSPECIFIED、1 UNKNOWN、2 INITIALIZATION、
  3 OPERATION、4 FULL_SYNC、5 AUTO_REPAIR、6 MANUAL_REPAIR、
  7 INTERNAL、8 USER_INITIATED、9 PREMIUM_BACKUP_RESTORE。
- TalkException: 1: code I32、2: reason STRING、3: parameterMap MAP。
  code の enum 値は未復元。

### エンドポイント（LEGY パス、26.20.0 classes13.dex の設定 enum）

| 用途 | パス | 既定タイムアウト |
|---|---|---|
| NORMAL（通常リクエスト） | /S4 | 120,000ms |
| LONG_POLLING | /P5（格納値は /P4、取得時に /P5 へ差し替え） | 4,200,000ms |
| NORMAL_POLLING | /NP5（格納値は /NP4） | 120,000ms |
| CANCEL_LONGPOLLING | /CP4 | 未確認 |
| COMPACT_MESSAGE | /C5 | 30,000ms |
| COMPACT_PLAIN_MESSAGE | /CA5 | 30,000ms |
| COMPACT_E2EE_MESSAGE | /ECA5 | 30,000ms |
| REGISTRATION | /api/v4/TalkService.do | 未確認 |
| CALL | /V4 | 未確認 |
| SQUARE | /SQ1 | 未確認 |

- どのメソッドがどのパスを使うか（sync が LONG_POLLING か等）は
  呼び出し側の対応付けが未確認。ホスト名も未確認（spec/03 と同じ）。
- wakeUpLongPolling メソッドが TalkService に存在する。

### 15.21.3 との照合

対象 struct 23件中21件が完全一致。差分は追加のみ:
Message に 28: updatedTime、Contact に 50: premiumBlocked と
51: hiddenFromList（いずれも 26.20.0 側）。

## 出典・provenance

- 観測方法: 静的解析（androguard で TField 定数と enum 定数を読み取り。
  struct 名は toString 文字列から同定。解析スクリプトと生データは
  ローカルの analysis/ のみ）
- 対象アプリ・バージョン: LINE Android 26.20.0（origin.apk、主）、
  15.21.3（照合）
- 観測日: 2026-12-30
- 参照資料または内部記録: DESIGN.md §2、spec/02、spec/03。
  生成コード・IDL の持ち込みなし。記録は事実のみ。

## 確信度

| 項目 | 確信度 | 根拠・残る不確実性 |
|---|---|---|
| メソッドの実在／不在 | 確定 | args struct の有無と文字列で両版確認 |
| フィールド番号・名前・型 | 確定 | TField 定数を両 APK で復元 |
| enum の名前→値 | 確定 | clinit 定数を復元（対象 enum 分） |
| コンテナ要素型（chats、operations） | 確定 | コピーコンストラクタの生成クラスで確認 |
| コンテナ要素型（その他） | 推定 | 名前と文脈から。read コード未確認 |
| エンドポイントのパスと用途名 | 確定 | 設定 enum の定数（26.20.0） |
| メソッド→パスの対応付け | 未確認 | 呼び出し側未解析 |
| ホスト名・ヘッダー | 未確認 | spec/03 と同じ |
| TalkException code の enum | 未確認 | 未復元 |
| seq / reqSeq の採番規則 | 未確認 | 実接続で確認 |
| sync の revision 初期値の取り方 | 未確認 | 実接続で確認 |

## 自前実装での再現メモ

- スキーマはデータとして持ち、spec/01 のコーデックで動的に
  エンコード／デコードする。未知フィールドは保持して素通しする。
- イベント受信は sync のロングポーリングを軸にし、
  lastRevision の永続化と hasMoreOps の追随を状態機械にする。
- fullSyncResponse / partialFullSyncResponse が返ったら、
  ローカル状態の再構築（getAllChatMids + getChats 等）に切り替える。
- OpType は未知の値を捨てず、生のまま利用者へ渡せる形にする。

## 検証テスト

- 目的: 本書の表を実接続で確定に上げる。
- 方法・合成データ:
  - 単体: 各 struct のエンコード／デコードを合成ベクタで検証。
  - 結合（サブ垢のみ）: getProfile 取得、テキスト sendMessage、
    sync で RECEIVE_MESSAGE を受け取る、getAllChatMids → getChats の順で
    チャット一覧が取れること。
  - 記録: 成否とエラーコードのみ。個人情報・トークンは記録しない。
- 合格条件: 上記結合がサブ垢＋公式アプリ実機で確認でき、
  メソッド→パスの対応付けとホスト名が確定に更新されていること。
- 関連テストまたは記録へのリンク: DESIGN.md §5 M2、spec/01、spec/03。
