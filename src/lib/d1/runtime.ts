import type { WorkersAiBinding } from '@/lib/ai/workersAi';
import { ApiError } from '@/lib/errors';
import type { D1Database, Fetcher, R2Bucket } from '@cloudflare/workers-types';

import { isLocalD1Origin } from './mode';
export { localD1, usingD1 } from './mode';

interface Bindings {
  DB: D1Database;
  // R2を有効化するまで本番は束縛なしで配備する。
  FILES?: R2Bucket;
  // チャットWorkerへのservice binding。秘密値(CHAT_TICKET_SECRET)と接続先(CHAT_WS_URL)は process.env から読む。
  CHAT?: Fetcher;
  // Workers AI。本番は wrangler.jsonc の ai で束縛する。ローカルは npm run demo（wrangler login 済み）か --workers-ai のときだけ。
  AI?: WorkersAiBinding;
}
const local = globalThis as typeof globalThis & { nicomaruD1?: Promise<{ env: Bindings }> };

async function bindings(): Promise<Bindings> {
  if (process.env.NICOMARU_DB === 'd1') {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    return (await getCloudflareContext({ async: true })).env as unknown as Bindings;
  }
  const origin = new URL(process.env.APP_BASE_URL ?? '');
  if (
    process.env.NICOMARU_DB !== 'd1-local' ||
    process.env.NODE_ENV !== 'development' ||
    !isLocalD1Origin(origin.origin)
  ) {
    throw new Error('D1ローカル検証専用の接続です');
  }
  // Workers向けの束ねにwranglerを含めないよう、指定子を変数にして実行時だけ読み込む。
  const wrangler = 'wrangler';
  local.nicomaruD1 ??= (
    import(/* webpackIgnore: true */ wrangler) as Promise<typeof import('wrangler')>
  ).then(({ getPlatformProxy }) =>
    getPlatformProxy<Bindings>({
      // Workers AI を使う起動は、その束縛を足した設定を読む（scripts/d1-local.mjs が指定する）
      configPath: process.env.NICOMARU_WRANGLER_CONFIG ?? 'cloudflare/wrangler.jsonc',
      persist: { path: `${process.env.NICOMARU_D1_DIR ?? '.wrangler/app-local'}/v3` },
    }),
  );
  return (await local.nicomaruD1).env;
}

export async function localDB(): Promise<D1Database> {
  return (await bindings()).DB;
}

export async function localFiles(): Promise<R2Bucket> {
  const files = (await bindings()).FILES;
  if (!files) throw new ApiError('SERVICE_UNAVAILABLE', '添付ファイルは現在準備中です');
  return files;
}

/** チャットWorkerへの通知口。未配備・未設定の環境では undefined（通知は何もしない）。 */
export async function chatService(): Promise<Fetcher | undefined> {
  return (await bindings()).CHAT;
}

/**
 * Workers AI の束縛。本番（d1）と、ローカルで明示的に有効にしたとき（NICOMARU_WORKERS_AI=on）だけ返す。
 * ローカルの束縛は Cloudflare アカウントへ実際に問い合わせて課金されるため、起動スクリプトが決めたときだけ使う。
 */
export async function workersAi(): Promise<WorkersAiBinding | undefined> {
  if (process.env.NICOMARU_DB !== 'd1' && process.env.NICOMARU_WORKERS_AI !== 'on')
    return undefined;
  return (await bindings()).AI;
}

/** 応答を返したあとも処理を続けさせる。本番は waitUntil、ローカルは常駐プロセスなので投げっぱなしにする。 */
export async function runInBackground(task: Promise<unknown>): Promise<void> {
  const guarded = task.catch((error: unknown) => console.error('[background]', error));
  if (process.env.NICOMARU_DB === 'd1') {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    (await getCloudflareContext({ async: true })).ctx.waitUntil(guarded);
  }
}
