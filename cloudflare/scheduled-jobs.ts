/**
 * Cloudflare Cron Triggers の入口から共有シークレット付き内部APIを呼び出す。
 * スケジュールはUTC。対応表は docs/Cloudflare定期処理.md に記録する。
 */
export const scheduledJobs: Readonly<Record<string, string>> = {
  // 毎日02:00 JST。古いレート制限記録の掃除（#360）。
  '0 17 * * *': '/api/internal/rate-limit-cleanup',
  // 毎日02:10 JST。案件終了180日後の削除・匿名化（#360）。
  '10 17 * * *': '/api/internal/case-purge',
  // 毎日02:20 JST。2年を過ぎた監査ログの削除（#360）。
  '20 17 * * *': '/api/internal/audit-log-purge',
  // 毎日04:00 JST。監視処理の定期実行。
  '0 19 * * *': '/api/internal/monitoring',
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
  const path = Object.hasOwn(scheduledJobs, controller.cron)
    ? scheduledJobs[controller.cron]
    : undefined;
  if (!path) {
    console.warn(`[scheduled] No internal API is configured for cron ${controller.cron}`);
    return;
  }

  const secret = env.INTERNAL_CRON_SECRET;
  if (!secret) throw new Error('[scheduled] INTERNAL_CRON_SECRET is not configured');
  if (!env.WORKER_SELF_REFERENCE)
    throw new Error('[scheduled] WORKER_SELF_REFERENCE is not configured');

  const response = await env.WORKER_SELF_REFERENCE.fetch(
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
