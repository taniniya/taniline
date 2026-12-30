# APK 解析補助ツール（開発専用）

このツールは TaniLine の M0.5 向け試作です。Android APK の DEX 文字列テーブルを読み、Thrift 関連クラス、サービス名らしいクラス、通話・E2EE 関連クラス、エンドポイント、メソッド名らしい文字列を**候補**として JSON にまとめます。APK 内のネイティブライブラリは名前とサイズを記録します。APK 全体の SHA-256 とサイズも記録します。

抽出された候補は確認済みの事実ではありません。難読化や文字列の使われ方によって空振りや誤検出が起こるため、人がレビューし、公式アプリでの観測と照合してから `spec/` に確信度付きで記録してください。DESIGN.md §3.4 の「静的抽出 → 前バージョンとの差分 → 人間による仕様化」という流れのうち、静的抽出と差分レポートを担います。仕様書やスキーマを自動生成するものではありません。

## 使い方

```sh
python3 tools/apk-extract/extract.py analysis/line-15.21.3.apk
python3 tools/apk-extract/extract.py analysis/line-15.21.3.apk --out analysis/extract-15.21.3.json
python3 tools/apk-extract/extract.py analysis/line-15.21.4.apk --out analysis/extract-15.21.4.json --diff analysis/extract-15.21.3.json
```

`--out` を省略すると、DEX 数、ネイティブライブラリ数、ユニーク文字列数、候補バケットごとの件数を表示します。`--diff` を指定すると、文字列候補の追加・削除（各最大 50 例）と、ネイティブライブラリの追加・削除・サイズ変更を Markdown で標準出力に表示します。

## ローカルデータ

APK と抽出生データはリポジトリにコミットしません。`.gitignore` の `analysis/` ルールでローカル出力を除外しています。JSON には候補文字列が含まれるため、レビューや共有時もローカル解析データとして扱ってください。

## テスト

```sh
python3 -m unittest discover -s tools/apk-extract -p 'test_*.py'
```
