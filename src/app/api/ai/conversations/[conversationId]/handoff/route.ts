/**
 * POST /api/ai/conversations/{conversationId}/handoff — 答えられなかった質問を案件チャットへ送る（#806、#814）。
 * 送れるのは自分の案件の会話の、「担当者に確認します」と返した質問だけ。同じ質問は二重に送らない。
 */
import { ok, parseBody, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { sendChatSignal } from '@/lib/chat/notify';
import { RATE_LIMITS } from '@/lib/constants';
import { handoffToChat } from '@/lib/d1/ai-conversations';
import { userRateLimit } from '@/lib/d1/auth-limits';
import { localDB } from '@/lib/d1/runtime';
import { aiHandoffSchema } from '@/lib/validation';
export const runtime = 'nodejs';

export const POST = route(
  async (request: Request, context: { params: Promise<{ conversationId: string }> }) => {
    const user = await requireRole('couple');
    const { conversationId } = await context.params;
    const { messageId } = await parseBody(request, aiHandoffSchema);
    const db = await localDB();
    await userRateLimit(db, 'chat_post', user.id, RATE_LIMITS.chatPost);
    const message = await handoffToChat(db, user, conversationId, messageId);
    await sendChatSignal({
      type: 'message',
      caseId: message.caseId,
      cursor: message.cursor,
      senderUserId: user.id,
    });
    return ok(message, 201);
  },
);
