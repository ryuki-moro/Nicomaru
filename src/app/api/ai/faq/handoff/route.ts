/**
 * POST /api/ai/faq/handoff — よくある質問で資料に答えが無かった質問を案件チャットへ送る（#874）。
 * 送れるのは新郎新婦が自分の案件について、送る時点でも資料に答えが無い質問だけ。作りは #814 にそろえる。
 */
import { ok, parseBody, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { sendChatSignal } from '@/lib/chat/notify';
import { RATE_LIMITS } from '@/lib/constants';
import { userRateLimit } from '@/lib/d1/auth-limits';
import { handoffFaqToChat } from '@/lib/d1/faq';
import { localDB } from '@/lib/d1/runtime';
import { faqAskSchema } from '@/lib/validation';
export const runtime = 'nodejs';

export const POST = route(async (request: Request) => {
  const user = await requireRole('couple');
  const { caseId, question } = await parseBody(request, faqAskSchema);
  const db = await localDB();
  await userRateLimit(db, 'chat_post', user.id, RATE_LIMITS.chatPost);
  const message = await handoffFaqToChat(db, user, caseId, question);
  await sendChatSignal({
    type: 'message',
    caseId: message.caseId,
    cursor: message.cursor,
    senderUserId: user.id,
  });
  return ok(message, 201);
});
