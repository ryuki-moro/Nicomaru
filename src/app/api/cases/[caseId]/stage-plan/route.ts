/**
 * PUT /api/cases/{caseId}/stage-plan — 演出ピンの保存（#417）。
 *
 * 新郎新婦だけが保存できる。版（version）が読み込んだときと食い違えば 409。
 * 権限・状態・会場の有無は src/lib/d1/stage.ts が DB の現在値で確かめる。
 */
import { ok, parseBody, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { stagePlanSaveSchema } from '@/lib/validation';
export const PUT = route(
  async (request: Request, context: { params: Promise<{ caseId: string }> }) => {
    const user = await requireRole('couple');
    const { caseId } = await context.params;
    const input = await parseBody(request, stagePlanSaveSchema);
    const { localDB } = await import('@/lib/d1/runtime');
    const { saveStagePlan } = await import('@/lib/d1/stage');
    return ok({ version: await saveStagePlan(await localDB(), user, caseId, input) });
  },
);
