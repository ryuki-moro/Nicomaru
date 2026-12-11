---
paths:
  - 'cloudflare/migrations/**'
---

# D1 マイグレーション

- 変更は新しいファイルで足す。名前は既存に続く4桁の連番と英語の短い説明（例 `0039_venue_notes.sql`）
- 適用済みのファイルは中身を書き換えない。wrangler は `d1_migrations` に記録された名前で適用済みかを判断する
- 番号を付け替えたときは `scripts/d1-renamed-migrations.mjs` の対応表に1行足す（Issue #266）
- 追加したら `npm run test:d1` を通す。本番への適用（`db:d1:migrate:remote`）は人が行う
