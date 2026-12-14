/**
 * POST /api/ai/faq — FAQ一次回答（9-7、Issue #326）。
 * couple は自分の案件、planner/admin は担当・自式場の案件について、式場の資料だけを根拠に答える。
 * 根拠が無いときは answer=null と message を返す（回答しない）。仕様は docs/FAQ一次回答AI.md。
 */
import { ok, parseBody, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { FAQ_NO_ANSWER_MESSAGE } from '@/lib/ai/faq';
import { askFaq } from '@/lib/d1/faq';
import { localDB, workersAi } from '@/lib/d1/runtime';
import { faqAskSchema } from '@/lib/validation';
export const runtime = 'nodejs';
export const POST = route(async (request: Request) => {
  const user = await requireRole('couple', 'planner', 'admin');
  const { caseId, question } = await parseBody(request, faqAskSchema);
  const result = await askFaq(await localDB(), user, caseId, question, await workersAi());
  return ok({ ...result, message: result.answer ? null : FAQ_NO_ANSWER_MESSAGE });
});
