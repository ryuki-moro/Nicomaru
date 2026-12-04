/**
 * POST /api/cases/{caseId}/stage-plan/review — 演出の確定・差し戻し（#417）。
 *
 * 担当プランナーと式場管理者だけ。結果は新郎新婦へ通知する（src/lib/d1/stage.ts の reviewStagePlan）。
 */
import { ok, parseBody, route } from '@/lib/api/route';
import { requireCaseWorker } from '@/lib/auth/session';
import { stagePlanReviewSchema } from '@/lib/validation';
export const POST = route(
  async (request: Request, context: { params: Promise<{ caseId: string }> }) => {
    const user = await requireCaseWorker();
    const { caseId } = await context.params;
    const input = await parseBody(request, stagePlanReviewSchema);
    const { localDB } = await import('@/lib/d1/runtime');
    const { reviewStagePlan } = await import('@/lib/d1/stage');
    return ok(await reviewStagePlan(await localDB(), user, caseId, input));
  },
);
