# 公式 APK 静的解析メモ（15.21.3）

## 観測事実

- 解析対象: LINE Android 15.21.3（公式ユニバーサル APK 配布物）
  - SHA-256: `7bb25bde366a5445e9ad0d821826e0acb6cf3cce6e0f29f87bb04dec4adbcf95`
  - サイズ: 190,235,503 バイト
  - 注: 実機の現行版（26.20.0 系）より古い。公式ユニバーサル配布が
    この版のため、まずこれを解析対象として固定する。
    新しい版が入手できたらパイプライン（DESIGN.md §3.4）で差分を取る。
- 構成: dex 13 ファイル、ネイティブライブラリ 76 本（armeabi-v7a）
- dex 文字列: ユニーク 464,312 件
  - thrift を含むクラス名: 4,947 件
    （うち `com/linecorp/square/protocol/thrift` 配下が大半）
  - Service を含むクラス名: 4,656 件
  - talk/square/call/andromeda/e2ee/letter 関連クラス名: 12,018 件
- クラス名は linecorp 配下を中心に大きく難読化されておらず、
  パッケージ名・クラス名から役割を推定できる箇所が多い。
- エンドポイント文字列 `/api/v4/TalkService.do` が存在する。
- メソッド名らしい文字列として `getProfile`、`sendMessage`、
  `acquireCallRoute`、`createQrCode`、`checkQrCodeVerified`、
  `getLastE2EEPublicKeys` が存在する。
- 主要ネイティブライブラリ:
  - `libandromeda.so`（約 12.6MB）— 通話メディア
  - `libandromeda-renderengine.so` — 通話映像描画
  - `liblegy.so` — LEGY トランスポート
  - `libltsm.so`（約 7.1MB）— リクエスト署名系と推定
  - `libcrypto3line.so` / `libssl3line.so` — 暗号・TLS
  - `libsqlcipher.so` — ローカル DB 暗号化

## 出典・provenance

- 観測方法: 静的解析（`tools/apk-extract` による dex 文字列抽出と
  APK 構成一覧。抽出生データはローカルの `analysis/` のみ）
- 対象アプリ・バージョン: LINE Android 15.21.3（公式ユニバーサル APK）
- 観測日: 2026-12-30
- 参照資料または内部記録: DESIGN.md §3.4

## 確信度

- 確定: 上記の構成・件数・文字列の存在（この APK についての事実）
- 推定: 各ネイティブライブラリの役割（名前からの推定）
- 未確認: 現行版（26.20.0 系）との差分、メソッドの引数・フィールド構成、
  署名方式の詳細。次段で dex のクラス構造解析と動的観測で裏を取る。

## 自前実装での再現メモ

- Thrift スキーマは、クラス名・メソッド名の候補から対象を絞り、
  フィールド番号は生成クラスの構造解析で復元する。
  生成コード自体は持ち込まない（DESIGN.md §2）。
- 通話は libandromeda の文字列・シンボル解析と、
  既存の差分仮説（provenance 参照）の照合から進める。

## 検証テスト

- 目的: 抽出結果の再現性
- 方法・合成データ: `tools/apk-extract` の単体テスト（合成 dex/APK）と、
  実 APK での再実行で件数が一致すること
- 合格条件: テスト成功、再実行で同一の件数

## 追記（2026-12-30）: 現行版 26.20.0 との差分

- 解析対象追加: LINE Android 26.20.0（versionCode 262000117）。
  Tanishi の端末由来の NPatch パッチ済み APK 内の `origin.apk`
  （公式本体）を取り出したもの。
  - SHA-256: `6583a69f9c325e2ce07a8cb3f2e355c000a7669707fcbd1fe93b6043ea96b384`
  - サイズ: 193,672,239 バイト
- 構成: dex 14 本、ネイティブライブラリ 73 本（arm64-v8a）
- dex 文字列: ユニーク 479,506 件（15.21.3: 464,312 件）
  - thrift を含むクラス名: 4,791 件（同 4,947 件）
  - Service を含むクラス名: 3,057 件（同 4,656 件）
  - talk/square/call 関連クラス名: 8,793 件（同 12,018 件）
- 15.21.3 より難読化が進み、読めるクラス名は減っている。
  ただし Thrift 生成 struct の toString 名と TField 定数は残っており、
  QR ログイン関連のフィールド表は両版で完全一致した（spec/03 参照）。
- 差分レポートは `tools/apk-extract --diff` で生成できる
  （抽出生データはローカルのみ）。
