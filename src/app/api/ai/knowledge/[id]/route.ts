/** PATCH /api/ai/knowledge/{id} — 資料の修正と無効化（active=false）。式場の admin のみ。 */
import { ok, parseBody, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { updateKnowledge } from '@/lib/d1/faq';
import { localDB } from '@/lib/d1/runtime';
import { knowledgePatchSchema } from '@/lib/validation';
export const runtime = 'nodejs';
export const PATCH = route(
  async (request: Request, context: { params: Promise<{ id: string }> }) => {
    const user = await requireRole('admin');
    const { id } = await context.params;
    await updateKnowledge(
      await localDB(),
      user,
      id,
      await parseBody(request, knowledgePatchSchema),
    );
    return ok({ id });
  },
);
