/**
 * Cloudflare Cron Triggers の入口から共有シークレット付き内部APIを呼び出す。
 * スケジュールはUTC。対応表は docs/Cloudflare定期処理.md に記録する。
 * Cron Triggers の数には上限があるため、同じ時刻に動かす処理は1つのCronにまとめ、上から順に呼ぶ。
 */
export const scheduledJobs: Readonly<Record<string, readonly string[]>> = {
  // 毎日03:00 JST。保持期限を過ぎたデータの削除・掃除を先に行い、その後の容量・利用件数
  // （usage_snapshots）の記録と、案件の遅れの度合いの再計算に削除後の状態を反映する。
  '0 18 * * *': [
    '/api/internal/case-purge',
    '/api/internal/audit-log-purge',
    '/api/internal/rate-limit-cleanup',
    '/api/internal/usage-rollup',
    '/api/internal/risk-recalculate',
  ],
  // 毎日08:00 JST。期限前・期限切れの通知を作って送る（朝に届くようにする）。
  '0 23 * * *': ['/api/internal/notifications-dispatch'],
  // 10分ごと。監視の想定間隔（BATCH_INTERVAL_SECONDS.monitoring = 600秒）に合わせる。
  '*/10 * * * *': ['/api/internal/monitoring', '/api/internal/ai-job-reclaim'],
};

interface ScheduledController {
  cron: string;
}

interface ScheduledEnv {
  INTERNAL_CRON_SECRET?: string;
  WORKER_SELF_REFERENCE?: {
    fetch(request: Request): Promise<Response>;
  };
}

interface ScheduledExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

export async function runScheduledJob(
  controller: ScheduledController,
  env: ScheduledEnv,
): Promise<void> {
  const paths = Object.hasOwn(scheduledJobs, controller.cron)
    ? scheduledJobs[controller.cron]
    : undefined;
  if (!paths || paths.length === 0) {
    console.warn(`[scheduled] No internal API is configured for cron ${controller.cron}`);
    return;
  }

  const secret = env.INTERNAL_CRON_SECRET;
  if (!secret) throw new Error('[scheduled] INTERNAL_CRON_SECRET is not configured');
  const worker = env.WORKER_SELF_REFERENCE;
  if (!worker) throw new Error('[scheduled] WORKER_SELF_REFERENCE is not configured');

  // 1つが失敗しても同じ時刻の残りの処理は止めず、最後にまとめて失敗として残す。
  const failures: string[] = [];
  for (const path of paths) {
    try {
      await callInternalApi(worker, path, secret);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(message);
      failures.push(message);
    }
  }
  if (failures.length > 0) throw new Error(failures.join('\n'));
}

async function callInternalApi(
  worker: NonNullable<ScheduledEnv['WORKER_SELF_REFERENCE']>,
  path: string,
  secret: string,
): Promise<void> {
  const response = await worker.fetch(
    new Request(`https://nicomaru${path}`, {
      method: 'POST',
      headers: { 'x-internal-cron-secret': secret },
    }),
  );
  if (!response.ok) {
    throw new Error(`[scheduled] Internal API ${path} returned HTTP ${response.status}`);
  }
  console.info(`[scheduled] Internal API ${path} completed with HTTP ${response.status}`);
}

export function scheduled(
  controller: ScheduledController,
  env: ScheduledEnv,
  context: ScheduledExecutionContext,
): void {
  context.waitUntil(runScheduledJob(controller, env));
}
