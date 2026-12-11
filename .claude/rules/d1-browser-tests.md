---
paths:
  - 'tests/d1/**/*.browser.mjs'
  - 'tests/d1/browser.mjs'
---

# D1 ブラウザテスト

- 先に `npm run dev:d1` を起動し、`http://127.0.0.1:3104/login` が開けるのを待ってから `npm run test:d1:browser` を実行する
- ブランチの切替・統合後は開発サーバーを再起動してから実行する
- 新しいファイルを足したら `package.json` の `test:d1:browser` の一覧にも加える（CI はこの一覧だけを実行する）
