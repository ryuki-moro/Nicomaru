/**
 * PATCH /api/cases/{caseId}/guest-responses/{responseId} — 同じ方の重なった回答をまとめる／戻す（#726）
 *
 * 新郎新婦（担当プランナーも可）が、回答1件（本人＋同伴者）を「まとめた回答」にする。
 * 回答は消さず、人数・席次・一覧から外すだけ。{ merged: false } で元に戻せる。
 * 案件へのアクセス可否とアーカイブ済みの拒否は mergeGuestResponse() が行う。
 */
import { noContent, parseBody, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { guestResponseMergeSchema } from '@/lib/validation';
export const PATCH = route(
  async (
    request: Request,
    context: { params: Promise<{ caseId: string; responseId: string }> },
  ) => {
    const user = await requireRole('couple', 'planner', 'admin');
    const { caseId, responseId } = await context.params;
    const input = await parseBody(request, guestResponseMergeSchema);
    const { localDB } = await import('@/lib/d1/runtime');
    const { mergeGuestResponse } = await import('@/lib/d1/guests');
    await mergeGuestResponse(await localDB(), user, caseId, responseId, input.merged);
    return noContent();
  },
);
