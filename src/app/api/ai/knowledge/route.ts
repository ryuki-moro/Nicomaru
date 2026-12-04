/** GET/POST /api/ai/knowledge — 式場の資料（FAQ一次回答の根拠）の一覧と登録。式場の admin のみ。 */
import { ok, parseBody, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { createKnowledge, listKnowledge } from '@/lib/d1/faq';
import { localDB } from '@/lib/d1/runtime';
import { knowledgeCreateSchema } from '@/lib/validation';
export const runtime = 'nodejs';
export const GET = route(async () => {
  const user = await requireRole('admin');
  return ok({ items: await listKnowledge(await localDB(), user) });
});
export const POST = route(async (request: Request) => {
  const user = await requireRole('admin');
  const input = await parseBody(request, knowledgeCreateSchema);
  return ok({ id: await createKnowledge(await localDB(), user, input) }, 201);
});
