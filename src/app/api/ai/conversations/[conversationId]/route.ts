/**
 * GET /api/ai/conversations/{conversationId} — AI会話と発言の一覧（#806、#811）。
 * アクセスできない案件の会話は 404。仕様は docs/AI会話.md。
 */
import { ok, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { getConversation } from '@/lib/d1/ai-conversations';
import { localDB } from '@/lib/d1/runtime';
export const runtime = 'nodejs';

export const GET = route(
  async (_request: Request, context: { params: Promise<{ conversationId: string }> }) => {
    const user = await requireRole('couple', 'planner', 'admin');
    const { conversationId } = await context.params;
    return ok(await getConversation(await localDB(), user, conversationId));
  },
);
