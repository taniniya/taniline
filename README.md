# TaniLine（仮称）

**WIPです。QRログインとプロフィール／チャット取得はセカンダリアカウントで実機確認済み（2026-12-30）。現在は改良フォーク [linejs-improved](https://github.com/taniniya/linejs-improved) 側に注力しており、本リポジトリは仕様調査の記録と自前実装として維持しています。**

LINEの公式クライアントではない、非公式のクライアントライブラリを目指す個人開発プロジェクトです。名称は仮であり、LINEの商標との近さを含めて変更する可能性があります。

> Unofficial project. Not affiliated with or endorsed by LINE Corporation.

非公式クライアントの利用や開発は、利用規約に抵触する可能性があります。アカウント制限のリスクがあるため、試用や検証にはセカンダリアカウントを使い、本番アカウントを使わないでください。

## AmeCall v0.1.0 の取り込み

`packages/taniline/` は AmeCall v0.1.0 を土台として取り込んだものです。由来とライセンス全文、改変内容は [NOTICE](NOTICE) を参照してください。

## 目標

通信の仕組みを調査して仕様化し、コードは自前で実装します。目標はQRログイン、メッセージ送受信、イベント購読、Letter Sealing（E2EE）、1:1およびグループ通話の音声送受信です。通話ではPCM/OpusストリームAPIを目指します。

### ロードマップ

- **M0 — 仕様と解析環境:** 仕様書テンプレート、provenance運用、解析対象の固定
- **M1 — ThriftとQRログイン:** セカンダリアカウントでログインし、プロフィールを取得
- **M2 — 平文メッセージ:** イベント受信とテキスト送信を実機で確認
- **M3 — Letter Sealing:** E2EEチャットで送受信し、公式アプリでも読めることを確認
- **M4 — メディア:** 画像・ファイルを送受信
- **M5 — 1:1音声通話:** 双方向音声と録音を確認
- **M6 — グループ音声送信:** 公式アプリ側で自前送信音声を確認
- **M7 — 公開整備:** npm公開、日英ドキュメント、サンプル、CI
- **M8 — 将来機能:** ビデオ、画面共有、OpenChat等を需要と難易度に応じて検討

各段階の完了確認はセカンダリアカウントと公式アプリで行う方針です。詳細は[仕様書一覧](spec/README.md)を参照してください。

## APIの状態

ルートの統合APIは未整備です（`packages/taniline/` に取り込み済みの実装があります）。以下は設計上の予定です。

```ts
// 計画中のAPI例。まだ実装されていません。
call.play(stream);
call.on("audio", handler);
```

## 開発方針

既存の非公式実装や公式アプリの解析から通信の仕組みを理解することはありますが、既存ライブラリのコード、生成型定義、文書やAPI命名をコピーしません。ただし、友人のAmeCall v0.1.0については、作者の承認を得てクレジット付きで取り込んでいます。LINEJSなどその他の既存実装については、仕組みの参照のみでコードは移していません。完全なクリーンルームとは称しません。濫用を目的とする機能（スパム、一斉送信、自動友だち追加など）は対象外です。

## AI使用について / AI-assisted development

このプロジェクトの調査・実装・検証・ドキュメント作成は、AIアシスタント
（Muse）の支援を受けて開発しています。実機検証と最終判断は人間が行っています。

> Development of this project (investigation, implementation, verification,
> and documentation) is AI-assisted (Muse). Live-device verification and
> final decisions are done by a human.

## ライセンス

MIT License。詳細は[LICENSE](LICENSE)を参照してください。
