/**
 * POST /api/ai/conversations/{conversationId}/messages — 質問に資料と履歴から答える（#806、#812）。
 * 根拠が無いときは「担当者に確認します」を返す。AIが使えないときは 503 で何も保存しない。仕様は docs/AI会話.md。
 */
import { ok, parseBody, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { askConversation } from '@/lib/d1/ai-conversations';
import { AI_UNAVAILABLE_MESSAGE } from '@/lib/ai/aiMessages';
import { ApiError } from '@/lib/errors';
import { localDB, workersAi } from '@/lib/d1/runtime';
import { aiConversationAskSchema } from '@/lib/validation';
export const runtime = 'nodejs';

export const POST = route(
  async (request: Request, context: { params: Promise<{ conversationId: string }> }) => {
    const user = await requireRole('couple');
    const { conversationId } = await context.params;
    const { question } = await parseBody(request, aiConversationAskSchema);
    const result = await askConversation(
      await localDB(),
      await workersAi(),
      user,
      conversationId,
      question,
    );
    if (result.status === 'unavailable')
      throw new ApiError('SERVICE_UNAVAILABLE', AI_UNAVAILABLE_MESSAGE);
    return ok(result);
  },
);
