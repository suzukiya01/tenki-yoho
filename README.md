# 天気図を見ない天気予報

個人用の晴天率カレンダーツール（配布しない）。
実装はCodexが担当。仕様はClaudeが作成した仕様書「天気図を見ない天気予報 仕様書（ドラフト）」に基づく。

作成日：2026-12-18

## 段階1の確認方法

Node.js 24 以上で実行します。

```sh
npm ci
npm test
npm run typecheck
npm run build
npm run verify:tokyo
```

`verify:tokyo` は無料の Open-Meteo API に接続し、東京駅の受け入れ条件を確認します。通常のテストはネット接続なしで実行できます。検証結果と進捗は [docs/progress.md](docs/progress.md) に記録します。
