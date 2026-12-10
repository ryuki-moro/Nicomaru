/**
 * POST /api/cases/{caseId}/stage-plan/submit — 演出ピンの提出（#417）。提出は担当プランナーへ通知する。
 */
import { ok, parseBody, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { stagePlanSubmitSchema } from '@/lib/validation';
export const POST = route(
  async (request: Request, context: { params: Promise<{ caseId: string }> }) => {
    const user = await requireRole('couple');
    const { caseId } = await context.params;
    const input = await parseBody(request, stagePlanSubmitSchema);
    const { localDB } = await import('@/lib/d1/runtime');
    const { submitStagePlan } = await import('@/lib/d1/stage');
    const version = await submitStagePlan(await localDB(), user, caseId, input.version);
    return ok({ version, status: 'submitted' });
  },
);
