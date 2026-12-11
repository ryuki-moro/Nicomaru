# Cloudflare定期処理

Cloudflare Cron Triggers はUTCで実行される。入口は `cloudflare/app-worker.mjs` の
`scheduled` handler、時刻と内部APIの対応は `cloudflare/scheduled-jobs.ts` に定義する。

| UTC        | 日本時間   | 内部API                                 | 用途                          |
| ---------- | ---------- | --------------------------------------- | ----------------------------- |
| 毎日 17:00 | 毎日 02:00 | `POST /api/internal/rate-limit-cleanup` | 古いレート制限記録の掃除      |
| 毎日 17:10 | 毎日 02:10 | `POST /api/internal/case-purge`         | 案件終了180日後の削除・匿名化 |
| 毎日 17:20 | 毎日 02:20 | `POST /api/internal/audit-log-purge`    | 2年を過ぎた監査ログの削除     |
| 毎日 19:00 | 毎日 04:00 | `POST /api/internal/monitoring`         | 監視処理の定期実行            |

内部APIには `INTERNAL_CRON_SECRET` を `x-internal-cron-secret` ヘッダーで渡す。
既存の `route(..., { source: 'internal-cron' })` が値を検証する。失敗時は例外にして
Worker の実行ログへ残し、応答本文やシークレットはログへ出さない。

## ローカル確認

1. `.dev.vars` にローカル専用の `INTERNAL_CRON_SECRET` を設定する。
2. `npx wrangler dev --config cloudflare/wrangler.jsonc --test-scheduled` でローカルWorkerを起動する。
3. 別のターミナルから `curl "http://localhost:8787/cdn-cgi/local/scheduled?cron=0+19+*+*+*"`
   を実行し、内部APIのHTTP 200と `batch_runs` の `monitoring` 実行記録を確認する。

追加の定期処理は、個別Issueで頻度を確定してからCronとこの表へ追加する。
