/**
 * GET/POST /api/ai/conversations — AI会話の履歴（#806、#811）。仕様は docs/AI会話.md。
 * 作成は新郎新婦が自分の案件だけ。一覧は案件にアクセスできる利用者（couple・planner・admin）。
 * 他の案件は 404。
 */
import { ok, parseBody, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { createConversation, listConversations } from '@/lib/d1/ai-conversations';
import { localDB } from '@/lib/d1/runtime';
import { badRequest } from '@/lib/errors';
import { aiConversationCreateSchema } from '@/lib/validation';
export const runtime = 'nodejs';

export const GET = route(async (request: Request) => {
  const user = await requireRole('couple', 'planner', 'admin');
  const caseId = new URL(request.url).searchParams.get('caseId');
  if (!caseId) throw badRequest([{ field: 'caseId', reason: '案件を指定してください' }]);
  return ok(await listConversations(await localDB(), user, caseId));
});

export const POST = route(async (request: Request) => {
  const user = await requireRole('couple');
  const { caseId } = await parseBody(request, aiConversationCreateSchema);
  return ok(await createConversation(await localDB(), user, caseId));
});
