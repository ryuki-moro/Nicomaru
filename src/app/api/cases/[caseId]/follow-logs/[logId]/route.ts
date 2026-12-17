/**
 * PATCH/DELETE /api/cases/{caseId}/follow-logs/{logId} — フォロー記録の修正・削除。
 *
 * 記録した本人だけが操作できる。本人判定は D1 側（updateFollowLog／deleteFollowLog）で行い、
 * 修正・削除は監査ログ（audit_logs）に残す。
 */
import { noContent, ok, parseBody, route } from '@/lib/api/route';
import { requireCaseWorker } from '@/lib/auth/session';
import { deleteFollowLog, updateFollowLog } from '@/lib/d1/follow';
import { localDB } from '@/lib/d1/runtime';
import { notFound } from '@/lib/errors';
import { isUuid } from '@/lib/uuid';
import { followLogSchema } from '@/lib/validation';

type Context = { params: Promise<{ caseId: string; logId: string }> };

export const PATCH = route(async (request: Request, context: Context) => {
  const user = await requireCaseWorker();
  const { caseId, logId } = await context.params;
  if (!isUuid(caseId) || !isUuid(logId)) throw notFound();
  const input = await parseBody(request, followLogSchema);
  return ok(await updateFollowLog(await localDB(), user, caseId, logId, input));
});
export const DELETE = route(async (_request: Request, context: Context) => {
  const user = await requireCaseWorker();
  const { caseId, logId } = await context.params;
  if (!isUuid(caseId) || !isUuid(logId)) throw notFound();
  await deleteFollowLog(await localDB(), user, caseId, logId);
  return noContent();
});
