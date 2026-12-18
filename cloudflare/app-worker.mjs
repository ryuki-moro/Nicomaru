// 本番Workerの入口。OpenNextの束ね（esbuild）は cloudflare:sockets を解決できないため、
// SMTP送信の worker-mailer はwranglerが束ねるこの入口で読み込み、Next側（notify/mailer.ts）へ渡す。
import * as workerMailer from 'worker-mailer';
import handler from '../.open-next/worker.js';
import { frontDoor, publicPageMemory } from './front-door.mjs';
import { scheduled as scheduledHandler } from './scheduled-jobs.ts';

globalThis.__workerMailer = workerMailer;

const rememberPublicPage = publicPageMemory();

/** Next.js を起こさずに返せる要求は前段で返す（無料プランのCPU 10ms 対策、#879・#887）。 */
async function fetch(request, env, ctx) {
  return (
    (await frontDoor(request, env)) ??
    rememberPublicPage(request, () => handler.fetch(request, env, ctx))
  );
}

export * from '../.open-next/worker.js';
export { scheduledHandler as scheduled };
export default { ...handler, fetch, scheduled: scheduledHandler };
