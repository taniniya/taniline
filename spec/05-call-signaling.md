# 通話シグナリング（経路取得・グループ通話・libandromeda 文字列）

## 観測事実

公式 APK 26.20.0（origin.apk）の dex クラス構造解析で、TalkService の
Thrift 生成 struct（classes14.dex の難読化パッケージ Lim8 配下）の
TField 定数（フィールド名・型 ID・フィールド番号）を読み取り、
15.21.3（classes4.dex）でも照合した。共通する 25 struct は
**両版で完全一致**（差分なし）。型 ID と包み方は spec/04 と同じ
（args に引数が直接並ぶ形と、フィールド2 `request` にリクエスト
struct が入る形が混在。result は 0: success、1: e = TalkException）。

### メソッドの実在確認

| メソッド | 実在 | 備考 |
|---|---|---|
| acquireCallRoute | あり | 1:1 通話の経路取得 |
| acquireGroupCallRoute | あり | グループ通話の経路取得（参加の入口） |
| acquireOACallRoute | あり | 公式アカウント通話 |
| acquirePaidCallRoute / lookupPaidCall | あり | 有料通話（PSTN） |
| getGroupCall | あり | グループ通話の状態取得 |
| inviteIntoGroupCall | あり | グループ通話への招待 |
| kickoutFromGroupCall | あり | グループ通話からの退出強制 |
| createGroupCallUrl / getGroupCallUrls / getGroupCallUrlInfo / updateGroupCallUrl / deleteGroupCallUrl / joinChatByCallUrl | あり | 通話 URL（リンク参加）系 |
| getCall / createGroupCall / joinGroupCall / leaveGroupCall | **なし** | 文字列自体が両版に存在しない。参加・退出はメディア層（libandromeda）の participate / 退出手続きと推定 |
| acquireSquareCallRoute / getSquareCall | **なし** | OpenChat 通話は LiveTalk 系（acquireLiveTalk、joinLiveTalk 等の文字列は存在。本書では未解析） |

### acquireCallRoute（1:1）

- args: 2: to STRING、3: callType I32（CallType enum、下記）、
  4: fromEnvInfo MAP（map<string,string> と推定）
- result: 0: success STRUCT（CallRoute）、1: e

CallRoute:

| 番号 | 名前 | 型 |
|---|---|---|
| 1 | fromToken | STRING |
| 2 | callFlowType | I32（enum: 1 NEW、2 PLANET） |
| 3 | voipAddress | STRING |
| 4 | voipUdpPort | I32 |
| 5 | voipTcpPort | I32 |
| 6 | fromZone | STRING |
| 7 | toZone | STRING |
| 8 | fakeCall | BOOL |
| 9 | ringbackTone | STRING |
| 10 | toMid | STRING |
| 11 | tunneling | STRING |
| 12 | commParam | STRING |
| 13 | stid | STRING |
| 14 | encFromMid | STRING |
| 15 | encToMid | STRING |
| 16 | switchableToVideo | BOOL |
| 17 | voipAddress6 | STRING |
| 18 | w2pGw | STRING |
| 19 | drCall | BOOL |
| 20 | stnpk | STRING |
| 21 | capabilities | LIST（要素型未確認） |

CallType enum: 1 AUDIO、2 VIDEO、3 FACEPLAY。

### acquireGroupCallRoute（グループ通話）

- args: 2: chatMid STRING、3: mediaType I32（MediaType enum、下記）、
  4: isInitialHost BOOL、5: capabilities LIST（要素型未確認）
- result: 0: success STRUCT（GroupCallRoute）、1: e

GroupCallRoute:

| 番号 | 名前 | 型 |
|---|---|---|
| 1 | token | STRING |
| 2 | cscf | STRUCT（CallHost） |
| 3 | mix | STRUCT（CallHost） |
| 4 | hostMid | STRING |
| 5 | capabilities | LIST（要素型未確認） |
| 6 | proto | I32（Protocol enum、下記） |
| 7 | voipAddress | STRING |
| 8 | voipUdpPort | I32 |
| 9 | voipTcpPort | I32 |
| 10 | fromZone | STRING |
| 11 | commParam | STRING |
| 12 | polarisAddress | STRING |
| 13 | polarisUdpPort | I32 |
| 14 | polarisZone | STRING |
| 15 | orionAddress | STRING |
| 16 | voipAddress6 | STRING |
| 17 | stnpk | STRING |

CallHost: 1: host STRING、2: port I32、3: zone STRING。

MediaType enum: 1 AUDIO、2 VIDEO、3 LIVE、4 PHOTOBOOTH。
Protocol enum: 1 STANDARD、2 CONSTELLA。

### getGroupCall / inviteIntoGroupCall / kickoutFromGroupCall

- getGroupCall args: 2: chatMid STRING
- getGroupCall result: 0: success STRUCT（GroupCall）、1: e
- inviteIntoGroupCall args: 2: chatMid STRING、3: memberMids LIST
  （要素 string と推定）、4: mediaType I32
- inviteIntoGroupCall result: 1: e のみ（success フィールドなし）
- kickoutFromGroupCall args: 2: kickoutFromGroupCallRequest STRUCT
  （KickoutFromGroupCallRequest: 1: chatMid STRING、
  2: targetMids LIST）
- kickoutFromGroupCall result: 0: success STRUCT
  （KickoutFromGroupCallResponse、空 struct）、1: e

GroupCall: 1: online BOOL、2: chatMid STRING、3: hostMid STRING、
4: memberMids LIST（要素 string と推定）、5: started I64、
6: mediaType I32、7: protocol I32、8: maxAllowableMembers I32。

### OA 通話・有料通話

- acquireOACallRoute args: 2: request STRUCT
  （AcquireOACallRouteRequest: 1: searchId STRING、
  2: fromEnvInfo MAP、3: otp STRING）
- result: 0: success STRUCT（AcquireOACallRouteResponse:
  1: oaCallRoute STRUCT）、1: e
- oaCallRoute の中身（toString 名なし）: 1: callRoute STRUCT
  （CallRoute と推定）、2: paidCallResponse STRUCT
- acquirePaidCallRoute args: 2: paidCallType I32、3: dialedNumber
  STRING、4: language STRING、5: networkCode STRING、
  6: disableCallerId BOOL、7: referer STRING、8: adSessionId STRING
- lookupPaidCall args: 2: dialedNumber STRING、3: language STRING、
  4: referer STRING
- 両 result: 0: success STRUCT（PaidCallResponse）、1: e
- PaidCallResponse: 1: host STRUCT（CallHost）、2: dialing STRUCT
  （PaidCallDialing）、3: token STRING、4: spotItems LIST
- PaidCallDialing: 1: type I32、2: dialedNumber STRING、
  3: serviceDomain STRING、4: productType I32、5: productName STRING、
  6: multipleProduct BOOL、7: callerIdStatus I32、10: balance I32、
  11: unit STRING、12: rate I32、13: displayCode STRING、
  14: calledNumber STRING、15: calleeNationalNumber STRING、
  16: calleeCallingCode STRING、17: rateDivision STRING、
  20: adMaxMin I32、21: adRemains I32、22: adSessionId STRING
- PaidCallType enum: 0 OUT、1 IN、2 TOLLFREE、3 RECORD、4 AD、
  5 CS、6 OA、7 OAM。productType enum: 0 COIN、1 CREDIT、
  2 MONTHLY、3 OAM。callerIdStatus enum: 0 NOT_SPECIFIED、
  1 VALID、2 VERIFICATION_REQUIRED、3 NOT_PERMITTED、
  4 LIMIT_EXCEEDED、5 LIMIT_EXCEEDED_AND_VERIFICATION_REQUIRED。

### 通話 URL 系

- createGroupCallUrl args: 2: request STRUCT
  （CreateGroupCallUrlRequest: 1: title STRING）
  result success: CreateGroupCallUrlResponse（1: url STRUCT）
- getGroupCallUrls args: 2: request STRUCT（GetGroupCallUrlsRequest、
  空）result success: GetGroupCallUrlsResponse（1: urls LIST）
- getGroupCallUrlInfo args: 2: request STRUCT
  （GetGroupCallUrlInfoRequest: 1: urlId STRING）
  result success: GetGroupCallUrlInfoResponse（1: title STRING、
  2: createdTimeMillis I64）
- updateGroupCallUrl args: 2: request STRUCT
  （UpdateGroupCallUrlRequest: 1: urlId STRING、
  2: targetAttribute STRUCT）result success:
  UpdateGroupCallUrlResponse（空）
- deleteGroupCallUrl args: 2: request STRUCT
  （DeleteGroupCallUrlRequest: 1: urlId STRING）
  result success: DeleteGroupCallUrlResponse（空）
- joinChatByCallUrl args: 2: request STRUCT
  （JoinChatByCallUrlRequest: 1: urlId STRING、2: reqSeq I32）
  result success: JoinChatByCallUrlResponse（1: chat STRUCT = Chat）
- GroupCallUrl: 1: urlId STRING、2: title STRING、
  3: createdTimeMillis I64

### エンドポイント

- LEGY パス設定に CALL = `/V4` が存在する（spec/04、26.20.0）。
  文字列 `/V4` は両版の dex に存在する。
- 上記メソッドが CALL パスを使うか、NORMAL（/S4）を使うかは
  呼び出し側の対応付けが未確認。ホスト名も未確認（spec/03・04 と同じ）。

### libandromeda.so 文字列の所見

対象: 26.20.0 arm64-v8a（13,339,168 バイト）と
15.21.3 armeabi-v7a（12,610,396 バイト）。両版でほぼ同一の
文字列集合だった（下記は両版共通、差分は明記）。

- **参加手続き（cassini participate）**: `pln_cassini_participate_req_set_*`
  が 34 種（26.20.0。15.21.3 は 33 種で
  `set_voip_stat_eligible` が無い）:
  app_svr_data_id、capas、comm_type_flags、credential、crt、
  dev_id、features、gmsid、gsid、m_chan_id、max_chan_cnt、
  mix_ip、mix_port、net_type、offer、orion_ip、p_zone、
  participant、path_check、pdtp_ondemand_streams、recv_rtp、
  room_attrs、room_id、speaker、stid、svc_id、svc_key、
  tgt_svc_id、ua、ue_extra_info、unavail_to_sec、
  user_extra_info、voip_stat_eligible（26 のみ）、x_zone。
  応答側 `pln_cassini_participate_rsp_get_*` は 16 種:
  answer、cfgs、comp_cfgs、comp_cfgs_type、comp_contents_type、
  container、contents、contents_type、join_ts、m_chan_id、
  rel_code、rel_phrase、releaser、result、role、stops。
  `jup_call_participate_conference` も存在する。
- **ue_extra_info**: create / retain / release と getter
  （type、display_name、local_ip、device_info、desc、obj）が
  pln_ / jup_ 両接頭辞で存在。文字列 `display_name` 自体も存在。
  setter 名は文字列に無い（構造体直接代入と推定）。
- **subscribe**: `pln_cassini_send_subscribe_req` /
  `send_unsubscribe_req`、subscribe_req の setter/getter
  （chan_id、chan_name、recv_media_update、recv_member_update、
  subs_type、use_data_sess）、`jup_call_subscribe_channel` /
  `unsubscribe_channel`、subgroup 購読系（subscribeSubgroup 等）が存在。
- **strmSpec**: `StrmSpec`、`jStrmSpec`、`StrmSpec__TpType`、
  `strm_spec.tp_type`、`jup_strm_spec_get_fec_bypass` /
  `set_fec_bypass`、`jup_stream_set_fec_bypass`、
  tx/rx attr の取得・交渉系（get_tx_attr_for_srcid、
  negotiate_rx_attr 等）、`jup_strm_spec_src_get_audio_ptime` が存在。
- **FEC**: `jup_stream_get_fec_pt`、`jup_stream_get_fec_srcid`、
  `kJupStreamPayloadFEC`（定数名のみ、値は未確認）、
  `fec_bypass` 文字列が存在。PT 値（127 かどうか）は文字列からは
  確認できない。
- **RTCP**: `ampMediaSendRtcp` / `SendRtcp2`、`amSrtpSendRtcp`、
  `srtp_protect_rtcp`、SDES/BYE 生成系が存在。送信周期を示す
  文字列・定数名は見つからなかった（約200ms 仮説は未裏付け）。
- **keepalive**: `jup_psess_start_keepalive`、
  `pln_sess_start_keepalive` / `stop_keepalive`、
  `pln_sess_get_keepalive_interval`、設定キー
  `CONN_KEEPALIVE_INTV_MS` / `CONN_KEEPALIVE_TIMEOUT_MS` /
  `CONN_KEEPALIVE_TIMEOUT_CNT`（型付き表記 `:INT` 付きも）、
  `kJupKeepaliveTolerableTimeoutCntWithoutBackupProxy`、
  ログ文字列 `keepalive timer is scheduled after %ums interval %ums`
  が存在。既定値（約10秒仮説）は文字列からは確認できない。
- **probe**: IBD 系の probe 送受信文字列
  （`pln_ibd_make_probe_req_payload`、`Failed to send probe`、
  `IBD result pkt received` 等）が多数存在。初期 probe バーストの
  有無は文字列からは判断できない。
- **コーデック**: SDP 用文字列
  `eas1/16000-eas1/8000-SnackWB/16000-SnackNB/8000-eas2/16000-eas3/16000-PCMA/8000-PCMU/8000`
  が存在。opus_encoder_create 等の Opus 実装シンボルも存在。
- **ALI**: `Invalid elem id %u for Rtp Extension (ALI)` が存在
  （15.21.3 で確認。RTP ヘッダー拡張であることの裏付け）。
  動的パラメータの詳細は未確認。
- **その他**: `commParam` / `pln_cassini_get_comm_param`、
  `PLANET_SERVER_TYPE__S_POLARIS` / `S_ORION`、
  `pln_cassini_participate_req_set_orion_ip`、
  `Constella`（Protocol enum と対応と推定）、
  SRTP 系（srtp_protect 系、ampMediaGenSrtpKey 等）が存在。
  `stnpk` 文字列は libandromeda 内に無い。

DESIGN.md §4.3 の差分仮説との関係: RTCP 周期・FEC PT 値・
keepalive 周期・probe 有無はいずれも文字列だけでは裏が取れず、
未確認のまま。display_name を含む ue_extra_info と
participate の付随項目（capas、features、speaker、ua 等）の
存在は確認できた。

## 出典・provenance

- 観測方法: 静的解析（androguard で TField 定数と enum 定数を
  読み取り、struct 名は toString 文字列から同定。
  libandromeda.so は印字可能文字列の抽出とキーワード検索。
  解析スクリプトと生データはローカルの analysis/ のみ）
- 対象アプリ・バージョン: LINE Android 26.20.0（origin.apk、主）、
  15.21.3（照合）
- 観測日: 2026-12-30
- 参照資料または内部記録: DESIGN.md §4.2・§4.3、spec/02、spec/04。
  生成コード・IDL の持ち込みなし。記録は事実のみ。

## 確信度

| 項目 | 確信度 | 根拠・残る不確実性 |
|---|---|---|
| メソッドの実在／不在 | 確定 | args struct の有無と文字列で両版確認 |
| フィールド番号・名前・型 | 確定 | TField 定数を両 APK で復元、25 struct 完全一致 |
| enum の名前→値 | 確定 | clinit 定数を復元（対象 enum 分） |
| コンテナ要素型（memberMids 等） | 推定 | 名前と文脈から。read コード未確認 |
| capabilities / fromEnvInfo の要素型 | 未確認 | 未復元 |
| CALL = /V4 の存在 | 確定 | 設定 enum（spec/04）と文字列の両版存在 |
| メソッド→パスの対応付け | 未確認 | 呼び出し側未解析 |
| libandromeda 文字列の存在 | 確定 | 両版の .so から直接抽出 |
| participate 項目の意味・必須性 | 推定〜未確認 | setter 名からの推定。値の作り方は未確認 |
| RTCP 周期 / FEC PT / keepalive 周期 / probe | 未確認 | 文字列では裏付け不可。キャプチャ再検証が必要 |
| commParam / stnpk / token の中身 | 未確認 | 実接続で確認 |
| LiveTalk 系メソッドのフィールド表 | 未確認 | 本書では未解析 |

## 自前実装での再現メモ

- 経路取得は TalkService の acquire* 系を入口にし、返ってきた
  token / commParam / ホスト情報（cscf・mix・polaris・orion）を
  メディア層の participate 手続きへ渡す形を想定する。
- グループ通話の参加・退出は Thrift メソッドではなくメディア層の
  手続き（cassini participate / subscribe）である前提で設計する。
- §4.3 の仮説（RTCP 周期、PT127 FEC、keepalive、probe）は
  公式キャプチャとの差分テストで切り分けてから採用する。
  文字列で確認できた ue_extra_info（display_name 等）と
  participate 付随項目は、送信側で欠けていないか優先的に点検する。

## 検証テスト

- 目的: 本書の表と仮説を実接続・キャプチャで確定に上げる。
- 方法・合成データ:
  - 単体: 各 struct のエンコード／デコードを合成ベクタで検証。
  - 結合（サブ垢のみ）: getGroupCall で状態取得、
    acquireGroupCallRoute で経路取得、公式アプリのグループ通話に
    参加して音声が聞こえること（DESIGN.md M6）。
  - 差分: 公式キャプチャ（匿名化）と自前出力の RTCP 周期・
    FEC ストリーム・keepalive・probe の比較。
  - 記録: 成否とエラーコードのみ。個人情報・トークンは記録しない。
- 合格条件: 上記結合がサブ垢＋公式アプリ実機で確認でき、
  §4.3 仮説の要否が切り分けられていること。
- 関連テストまたは記録へのリンク: DESIGN.md §4.3・§5 M5/M6、
  spec/01、spec/04。
