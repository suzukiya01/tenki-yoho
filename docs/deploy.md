# GitHub Pages への公開

- リポジトリは [suzukiya01/tenki-yoho](https://github.com/suzukiya01/tenki-yoho)。
- 公開先は [天気図を見ない天気予報](https://suzukiya01.github.io/tenki-yoho/)。
- 公開方式は GitHub Pages の GitHub Actions。公開リポジトリの `main` を使用する。

## ローカルで確認する

Node.js 24 で次を実行します。

```sh
npm ci
npm test
npm run typecheck
npm run build
npm run preview
```

プレビューは `/tenki-yoho/` で開きます。ビルド出力 `dist/` に HTML、404ページ、マニフェスト、Service Worker、アイコンが入ります。共有リンクは `/tenki-yoho/?…` で開きます。旧 `/tenki-yoho/view` は GitHub Pages の404ページから、クエリを保持してトップページへ移動します。HTML の robots メタタグで `noindex, nofollow` を指定しています。[Vite の GitHub Pages 設定](https://vite.dev/guide/static-deploy.html#github-pages)・[GitHub Pages のカスタム404](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-custom-404-page-for-your-github-pages-site)

## 公開と更新

1. リポジトリの **Settings → Pages → Source** で **GitHub Actions** を選択します。
2. `main` に push すると `Deploy GitHub Pages` が動作します。Node.js 24 で `npm ci`、`npm test`、`npm run build` を実行し、`dist/` をアップロードして公開します。初回の Pages 有効化後など、必要に応じて Actions の **Run workflow** で再実行できます。
3. 公開後は HTTPS のトップページ、コピーした共有リンク、`manifest.webmanifest` と `sw.js` を確認します。公開リポジトリと配信ページは閲覧可能です。
4. ホーム画面からオフラインで使う場合は、端末で一度オンラインの状態で開き、地点データを取得・保存してからホーム画面に追加します。地図タイル、住所検索、未取得の気象データ、Google カレンダーには通信が必要です。

[GitHub Pages の公開方法](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)・[公開用ワークフローの公式ガイド](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
