# Thrift Compact Protocol コーデック仕様

## 観測事実

Apache Thrift の公開仕様（Compact Protocol）に基づく。
LINE 固有のサービス・メソッド・フィールド構成はこの文書の対象外で、
別途仕様化する。

### 型 ID

| ID | 型 |
|----|----|
| 0 | STOP |
| 1 | BOOLEAN_TRUE |
| 2 | BOOLEAN_FALSE |
| 3 | BYTE |
| 4 | I16 |
| 5 | I32 |
| 6 | I64 |
| 7 | DOUBLE |
| 8 | BINARY |
| 9 | LIST |
| 10 | SET |
| 11 | MAP |
| 12 | STRUCT |

### 符号化規則

- 整数（i16/i32/i64）は zigzag 変換してから varint で書く。
  byte は 1 バイトそのまま。
- double は IEEE 754 binary64 をリトルエンディアン 8 バイトで書く。
- binary/string は varint 長さ + 本体。string は UTF-8。
- struct フィールドヘッダ:
  - 前フィールド ID との差が 1〜15 なら 1 バイト `(差 << 4) | 型ID`
  - それ以外は 1 バイト型ID + i16 フィールド ID（ビッグエンディアン）
  - bool フィールドは値がヘッダの型 ID（TRUE/FALSE）に入り、本体なし
  - struct 終端は STOP (0x00)
- list/set ヘッダ:
  - 要素数 < 15: 1 バイト `(要素数 << 4) | 要素型ID`
  - 要素数 >= 15: 1 バイト `0xf0 | 要素型ID` + varint 要素数
  - 要素が bool の場合、本体は 1 バイト（TRUE=1 / FALSE=2 の型 ID 値）
- map ヘッダ: varint 要素数。要素数 > 0 のとき
  1 バイト `(キー型ID << 4) | 値型ID` が続く。
  要素数 0 のとき型バイトは無い。

### テストベクタ（合成）

| 値 | バイト列 |
|----|----------|
| struct {1: i32 1} | `15 02 00` |
| struct {1: i32 -1} | `15 01 00` |
| struct {1: i32 300} | `15 d8 04 00` |
| struct {1: string "hi"} | `18 02 68 69 00` |
| struct {1: bool true} | `11 00` |
| struct {1: bool false} | `12 00` |
| struct {2: i32 1} | `25 02 00` |
| struct {20: i32 1} | `05 00 14 02 00` |
| struct {1: list<i32> [1, -1]} | `19 25 02 01 00` |
| struct {1: map<string,i32> {"a": 1}} | `1b 01 85 01 61 02 00` |
| struct {1: map<string,i32> {}} | `1b 00 00` |
| struct {1: i64 1} | `16 02 00` |
| struct {} | `00` |

## 出典・provenance

- 観測方法: 公開標準仕様（Apache Thrift Compact Protocol）
- 対象アプリ・バージョン: 該当なし（標準仕様）
- 観測日: 2026-12-30
- 参照資料または内部記録: DESIGN.md §4.1

## 確信度

- 確定（公開標準仕様の範囲）
- LINE サーバーがこの標準どおりに振る舞うかは、M1 の実接続で検証する。
  差異があればこの文書に追記する。

## 自前実装での再現メモ

- スキーマ駆動の動的値（TValue）として実装し、生成コードを持たない。
- 未知フィールドは保持して再符号化できること（前方互換）。
- i64 は bigint で扱う。i32 は number、範囲外はエラー。
- 不正入力（切り詰め、未知型 ID、過大な長さ）は例外で知らせる。
  長さ上限を設けてメモリ枯渇を防ぐ。

## 検証テスト

- 目的: 上記ベクタの符号化・復号化一致と、ラウンドトリップ
- 方法・合成データ: 上表のベクタ、ネスト struct、list/map の境界
  （要素数 14/15/16）、bool 要素 list、空コレクション、不正入力
- 合格条件: 全ベクタ一致、ラウンドトリップで値が保たれる
