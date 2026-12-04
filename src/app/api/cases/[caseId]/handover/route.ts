/**
 * POST /api/cases/{caseId}/handover — 担当引継ぎサマリー（9-9）の下書きをAIへ依頼する。
 *
 * AIへ渡す入力はサーバー側で組み立てる（宿題の集約・最新のフォロー記録と打ち合わせ記録。
 * 氏名・連絡先は伏せる）。画面から本文を受け取らないので、7-4 の「入力は最小限」を
 * クライアントの実装に依存させない。結果の確認・保存は PATCH /api/ai/jobs/{jobId}。
 */
import { ok, route } from '@/lib/api/route';
import { requireCaseWorker } from '@/lib/auth/session';
import { enqueueHandover } from '@/lib/d1/ai-ext';
import { localDB } from '@/lib/d1/runtime';
import { notFound } from '@/lib/errors';
import { isUuid } from '@/lib/uuid';

export const runtime = 'nodejs';
export const POST = route(
  async (_request: Request, context: { params: Promise<{ caseId: string }> }) => {
    const user = await requireCaseWorker();
    const { caseId } = await context.params;
    if (!isUuid(caseId)) throw notFound();
    const { id } = await enqueueHandover(await localDB(), user, caseId);
    return ok({ id, status: 'queued' }, 201);
  },
);
