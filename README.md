# 天気図を見ない天気予報

個人用の晴天率カレンダーツール（配布しない）。
実装はCodexが担当。仕様はClaudeが作成した仕様書「天気図を見ない天気予報 仕様書（ドラフト）」に基づく。

作成日：2026-12-18

## ブラウザで使う

Node.js 24 以上で `npm ci`、`npm run dev` を実行し、表示されたローカルURLを開きます。`npm run build` で `dist/` に配信用のファイルが生成されます。ビルド結果は `npm run preview` で確認できます。

住所・地名検索の補完に使う Nominatim は、国土地理院で見つからなかったときの手動検索に限り、同じ検索結果を端末に保存します。公開サービスなので個人の住所など機密情報を入力せず、1秒1回の上限に従います。配信先の `geocoding.json` の `nominatimSearchUrl` を変更すると接続先を切り替えられ、`null` にすると無効になります。[Nominatim利用ポリシー](https://operations.osmfoundation.org/policies/nominatim/)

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

## 画面の確認方法

`npm run build` の後に `npm run verify:ui` を実行すると、Chromiumで画面を操作し、`docs/screenshots/` の画像を更新します。Windowsの既定の場所にChromeまたはEdgeがない場合は `TENKI_CHROMIUM` で指定できます。標準では気象APIを模擬し、`TENKI_ARCHIVE_JSON` に東京駅の30年分の取得済みOpen-Meteo応答を指定すると、その過去データを使って検証できます。

`npm run verify:stage3` は詳細・方角地図・2地点比較・候補日抽出を検証し、段階3の画像10枚を保存します。`TENKI_COMPARE_JSON` と `TENKI_FORECAST_JSON` で、比較地点の過去データと東京駅の予報の取得済み応答を指定できます。段階2の画像を更新せずに回帰を確認する場合は `TENKI_SKIP_SCREENSHOTS=1` を設定して `npm run verify:ui` を実行します。

`npm run verify:stage4` は実データを使い、共有リンク・印刷・方角の地図・オフライン起動を検証します。`TENKI_HOURLY_DIR` は2016〜2025年の各年の6月時間別応答（`2016.json`〜`2025.json`）を置いたディレクトリです。印刷の確認には Poppler の `pdfinfo`・`pdftoppm` を使用します。配信の準備と作業手順は [docs/deploy.md](docs/deploy.md) に記載しています。
