/**
 * POST   /api/cases/{caseId}/tasks/{taskId}/attachment — やることにPDFを付ける・差し替える（#875）
 * DELETE /api/cases/{caseId}/tasks/{taskId}/attachment — 付けたPDFを外す
 *
 * プランナー・管理者だけ。見える範囲は案件の scope（src/lib/d1/files.ts）。
 * 新郎新婦は /api/files/{fileId}/download から開く。
 */
import { noContent, ok, route } from '@/lib/api/route';
import { requireCaseWorker } from '@/lib/auth/session';
import { INPUT_LIMITS } from '@/lib/constants';
import { badRequest } from '@/lib/errors';

// node:crypto を使うため Node ランタイムで動かす
export const runtime = 'nodejs';

interface Context {
  params: Promise<{ caseId: string; taskId: string }>;
}

export const POST = route(async (request: Request, context: Context) => {
  const user = await requireCaseWorker();
  const { caseId, taskId } = await context.params;
  const tooLarge = badRequest([{ field: 'file', reason: 'PDFは1件5MBまでにしてください' }]);
  // multipart 全体をメモリへ展開する前に、宣言サイズで明らかな超過を弾く
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > INPUT_LIMITS.fileBytes + 64 * 1024) throw tooLarge;
  const file = (await request.formData().catch(() => null))?.get('file');
  if (!(file instanceof File) || file.size === 0)
    throw badRequest([{ field: 'file', reason: 'PDFを選んでください' }]);
  if (file.size > INPUT_LIMITS.fileBytes) throw tooLarge;
  const bytes = await file.arrayBuffer();
  const { attachTaskPdf, isPdf } = await import('@/lib/d1/files');
  if (!isPdf(file, bytes)) throw badRequest([{ field: 'file', reason: 'PDFを選んでください' }]);
  const { localDB, localFiles } = await import('@/lib/d1/runtime');
  return ok(
    await attachTaskPdf(await localDB(), await localFiles(), user, caseId, taskId, file, bytes),
    201,
  );
});

export const DELETE = route(async (_request: Request, context: Context) => {
  const user = await requireCaseWorker();
  const { caseId, taskId } = await context.params;
  const { localDB, localFiles } = await import('@/lib/d1/runtime');
  const { detachTaskPdf } = await import('@/lib/d1/files');
  await detachTaskPdf(await localDB(), await localFiles(), user, caseId, taskId);
  return noContent();
});
