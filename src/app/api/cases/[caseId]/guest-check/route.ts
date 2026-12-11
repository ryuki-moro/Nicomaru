/**
 * POST /api/cases/{caseId}/guest-check — ゲスト回答の表記ゆれ・敬称チェック（9-4 ②）のジョブ投入。
 *
 * 提出CSVの不備チェック（/api/submissions/{id}/defect-check）と同じ理由で、専用のAPIにしている。
 * LLM へ渡す本文（氏名・ふりがな・住所だけ）はサーバーで組み立てる。画面が持っている文字列を
 * そのまま入力にすると、7-4 の入力最小化をサーバー側で担保できないため。
 *
 * ①ルールの指摘はこのAPIを経由しない。案件詳細を開くたびに毎回かける（lib/ai/guestCheck.ts）。
 */
import { checkGuestResponses } from '@/lib/ai/guestCheck';
import { ok, route } from '@/lib/api/route';
import { requireCaseWorker } from '@/lib/auth/session';
import { unprocessable } from '@/lib/errors';

export const runtime = 'nodejs';

export const POST = route(
  async (_request: Request, context: { params: Promise<{ caseId: string }> }) => {
    const user = await requireCaseWorker();
    const { caseId } = await context.params;
    const { localDB } = await import('@/lib/d1/runtime');
    const { loadGuestBook } = await import('@/lib/d1/guests');
    const { enqueueJob } = await import('@/lib/d1/ai');
    const db = await localDB();
    const checked = checkGuestResponses((await loadGuestBook(db, user, caseId)).responses);
    if (checked.llmInput === '') throw unprocessable('まだゲストの回答が届いていません');
    const jobId = await enqueueJob(db, user, {
      caseId,
      jobType: 'defect_check',
      relatedTaskId: null,
      input: { ref: { table: 'case_guests', id: caseId }, text: checked.llmInput, params: {} },
    });
    return ok({ jobId, rowCount: checked.rows.length }, 202);
  },
);
