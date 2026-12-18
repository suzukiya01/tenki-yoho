# Cloudflare Pages へのデプロイ

## ローカルでビルドする

プロジェクトのルートで Node.js 24 を使います。

```sh
npm ci
npm test
npm run typecheck
npm run build
npm run preview
```

配信ファイルは `dist/` に生成されます。`index.html`、`_headers`、`_redirects`、`manifest.webmanifest`、`sw.js`、PWAアイコンが含まれます。`/` は通常起動、`/view` は共有リンク用です。共有リンクのクエリを保持したまま `/view` をSPAへ内部転送します。[Cloudflare Pagesのリダイレクト](https://developers.cloudflare.com/pages/configuration/redirects/)

## 制作責任者が行う作業

1. 利用する GitHub の非公開リポジトリを決め、今回のローカルコミットを反映する。参照用の原画・未追跡の指示書・API検証用ファイルを配信対象に含める必要はない。
2. 利用する Cloudflare アカウントで、PagesのGit連携と公開範囲を確認する。非公開リポジトリの設定はソース側に適用される。配信URLも本人だけに制限する場合は、本番ホスト名に本人だけを許可するCloudflare Accessポリシーを用意する。プレビュー向けのAccessを有効にした場合も、本番の `pages.dev` とカスタムドメインはそれぞれの設定を確認する。`noindex` は検索エンジン向けの指示で、閲覧権限はAccessで制御する。[Pagesのプレビュー設定](https://developers.cloudflare.com/pages/configuration/preview-deployments/#customize-preview-deployments-access)・[Pagesの既知の問題と本番へのAccess設定](https://developers.cloudflare.com/pages/platform/known-issues/)
3. 公開範囲の確認後、Workers & PagesのPagesで「既存のGitリポジトリをインポート」を選ぶ。連携先を今回の非公開リポジトリに絞り、次の値でビルドする。[PagesのGit連携](https://developers.cloudflare.com/pages/get-started/git-integration/)・[ビルドイメージのNode設定](https://developers.cloudflare.com/pages/configuration/build-image/)

| 設定 | 値 |
| --- | --- |
| 本番ブランチ | `main` |
| ルートディレクトリ | リポジトリのルート |
| フレームワークプリセット | なし |
| ビルドコマンド | `npm run build` |
| ビルド出力 | `dist` |
| 環境変数 | `NODE_VERSION=24` |

4. デプロイ後、HTTPSの本番URLで通常画面・共有リンク・`/manifest.webmanifest`・`/sw.js` を開く。`/` と `/view` のヘッダーで `X-Robots-Tag: noindex, nofollow` を確認する。Accessを使う場合は未認証ブラウザで閲覧できないことも確認する。[Pagesのカスタムヘッダー](https://developers.cloudflare.com/pages/configuration/headers/)
5. 実機で一度オンラインの状態で開き、地点データを取得・保存してからホーム画面に追加する。その後、機内モードで再起動し、オンライン時に取得した地点のデータが出ることを確認する。地図タイル、住所検索、未取得の気象データ、Googleカレンダーを開く操作には通信が必要。

APIキーや請求先の設定は不要です。今回はローカルのビルドと検証まで実施しています。
