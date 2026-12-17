# Cloudflare定期処理

Cloudflare Cron Triggers はUTCで実行される。入口は `cloudflare/app-worker.mjs` の
`scheduled` handler、時刻と内部APIの対応は `cloudflare/scheduled-jobs.ts` に定義する。

| Cron           | UTC        | 日本時間   | 内部API（上から順に呼ぶ）                   | 用途                                                                |
| -------------- | ---------- | ---------- | ------------------------------------------- | ------------------------------------------------------------------- |
| `0 18 * * *`   | 毎日 18:00 | 毎日 03:00 | `POST /api/internal/case-purge`             | 終了から180日を過ぎた案件の個人情報・ファイルの削除（`case_purge`） |
|                |            |            | `POST /api/internal/audit-log-purge`        | 2年を過ぎた監査ログの削除（`audit_log_purge`）                      |
|                |            |            | `POST /api/internal/rate-limit-cleanup`     | 古いレート制限記録の掃除（`rate_limit_cleanup`）                    |
|                |            |            | `POST /api/internal/usage-rollup`           | 容量・利用件数の日次集計（`usage_rollup`）                          |
|                |            |            | `POST /api/internal/risk-recalculate`       | 案件の遅れの度合いの再計算（`risk_recalculate`）                    |
| `0 23 * * *`   | 毎日 23:00 | 毎日 08:00 | `POST /api/internal/notifications-dispatch` | 期限前・期限切れ通知の生成と送信（`notifications_dispatch`）        |
| `*/10 * * * *` | 10分ごと   | 10分ごと   | `POST /api/internal/monitoring`             | 障害条件の監視（`monitoring`）                                      |
|                |            |            | `POST /api/internal/ai-job-reclaim`         | 打ち切られたAIジョブの回収（`ai_job_reclaim`）                      |

Cron Triggers の数には上限があるため、同じ時刻に動かす処理は1つのCronにまとめる。
1つの処理が失敗しても同じCronの残りの処理は続け、最後にまとめて失敗としてWorkerのログに残す
（各処理の成否は `batch_runs` にも残る）。削除・掃除を先に行い、その後の集計に削除後の状態を反映する。
リスク再計算は深夜、通知は利用者が読む朝に送る。
通知は同じ案件・宿題・宛先・種別で1日1通に制限されている（0030の一意制約）ため、
同じ日に再実行しても二重には届かない。

AIジョブの回収は、`locked_at` から3分を超えて `processing` の
ままのジョブを `queued` へ戻し、`attempts` が3回に達していれば `failed` にする。
応答後の処理が打ち切られたジョブが対象で、最長で3分＋10分後に戻る。

監視の間隔は `src/lib/monitoring/config.ts` の `BATCH_INTERVAL_SECONDS` に合わせる。
監視は `MONITOR_ENABLED_JOBS`（未設定なら既定の処理一覧）の各処理が間隔の2倍を超えて
動いていないと「未実行」として警告する。まだCronに載せていない処理があるうちは、
本番のダッシュボードで `MONITOR_ENABLED_JOBS` をCronに載せた処理名
（例: `case_purge,audit_log_purge,rate_limit_cleanup,usage_rollup,risk_recalculate,notifications_dispatch,ai_job_reclaim`）に絞る。

削除系（`case_purge`・`audit_log_purge`）は取り消せない。本番で初めて動かす前に、DB担当に
D1 の復元点（Time Travel のブックマーク）を記録してもらう。

内部APIには `INTERNAL_CRON_SECRET` を `x-internal-cron-secret` ヘッダーで渡す。
既存の `route(..., { source: 'internal-cron' })` が値を検証する。失敗時は例外にして
Worker の実行ログへ残し、応答本文やシークレットはログへ出さない。

## ローカル確認

本番と同じ入口（`cloudflare/app-worker.mjs`）を手元で動かす。`cloudflare/wrangler.jsonc` には
入口と Cron が無いため、ルートの `wrangler.jsonc` を `--local` で使う（本番のD1・R2には触れない）。

1. `npm run cf:build` で OpenNext の生成物（`.open-next/`）を作る。
2. ローカル専用の値を入れた環境ファイル（例: `/tmp/cron.vars`）に `INTERNAL_CRON_SECRET`・
   `PII_ENCRYPTION_KEY`・`PII_HMAC_KEY` を書く（`case-purge` はPII鍵が無いと失敗として記録される）。
3. `npx wrangler d1 migrations apply nicomaru --local --config wrangler.jsonc --persist-to /tmp/cron-local`
4. `npx wrangler dev --config wrangler.jsonc --test-scheduled --local --persist-to /tmp/cron-local --env-file /tmp/cron.vars`
5. 別のターミナルから `curl "http://localhost:8787/cdn-cgi/local/scheduled?cron=0+18+*+*+*"` などで
   Cronを起こし、`batch_runs` に各処理名の実行記録（成否・件数）が残ることを確認する。
   監視とAIジョブの回収は `cron=*/10+*+*+*+*`、通知は `cron=0+23+*+*+*`。

追加の定期処理は、個別Issueで頻度を確定してからCronとこの表へ追加する。
