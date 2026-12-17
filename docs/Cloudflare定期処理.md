# Cloudflare定期処理

Cloudflare Cron Triggers はUTCで実行される。入口は `cloudflare/app-worker.mjs` の
`scheduled` handler、時刻と内部APIの対応は `cloudflare/scheduled-jobs.ts` に定義する。

| Cron           | UTC        | 日本時間   | 内部API                             | 用途                                           |
| -------------- | ---------- | ---------- | ----------------------------------- | ---------------------------------------------- |
| `0 18 * * *`   | 毎日 18:00 | 毎日 03:00 | `POST /api/internal/usage-rollup`   | 容量・利用件数の日次集計（`usage_rollup`）     |
| `*/10 * * * *` | 10分ごと   | 10分ごと   | `POST /api/internal/monitoring`     | 障害条件の監視（`monitoring`）                 |
|                |            |            | `POST /api/internal/ai-job-reclaim` | 打ち切られたAIジョブの回収（`ai_job_reclaim`） |

同じCronの処理は上から順に呼ぶ。AIジョブの回収は、`locked_at` から3分を超えて `processing` の
ままのジョブを `queued` へ戻し、`attempts` が3回に達していれば `failed` にする。
応答後の処理が打ち切られたジョブが対象で、最長で3分＋10分後に戻る。

監視の間隔は `src/lib/monitoring/config.ts` の `BATCH_INTERVAL_SECONDS` に合わせる。
監視は `MONITOR_ENABLED_JOBS`（未設定なら既定の処理一覧）の各処理が間隔の2倍を超えて
動いていないと「未実行」として警告する。まだCronに載せていない処理があるうちは、
本番のダッシュボードで `MONITOR_ENABLED_JOBS` をCronに載せた処理名（例: `usage_rollup,ai_job_reclaim`）に絞る。

内部APIには `INTERNAL_CRON_SECRET` を `x-internal-cron-secret` ヘッダーで渡す。
既存の `route(..., { source: 'internal-cron' })` が値を検証する。失敗時は例外にして
Worker の実行ログへ残し、応答本文やシークレットはログへ出さない。

## ローカル確認

1. `.dev.vars` にローカル専用の `INTERNAL_CRON_SECRET` を設定する。
2. `npx wrangler dev --config cloudflare/wrangler.jsonc --test-scheduled` でローカルWorkerを起動する。
3. 別のターミナルから `curl "http://localhost:8787/cdn-cgi/local/scheduled?cron=*/10+*+*+*+*"`
   を実行し、内部APIのHTTP 200と `batch_runs` の `monitoring`・`ai_job_reclaim` 実行記録を確認する。
   日次集計は `cron=0+18+*+*+*` で起こし、`usage_rollup` の記録と `usage_snapshots` の行を確認する。

追加の定期処理は、個別Issueで頻度を確定してからCronとこの表へ追加する。
