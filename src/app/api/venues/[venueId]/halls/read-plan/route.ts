/**
 * POST /api/venues/{venueId}/halls/read-plan … 会場の図面写真から登録フォームの下書きを読み取る（#789）。
 * 何も保存しない。扱えるのは会場を登録できる人（system_admin と、その式場の admin・planner）。
 * デモで Workers AI が使えないときは、決まった読み取り結果を返す。
 */
import { DEMO_HALL_PLAN, hallPlanRequestSchema, readHallPlan } from '@/lib/ai/hallPlan';
import { ok, parseBody, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { demoLogin } from '@/lib/d1/mode';
import { ApiError, notFound } from '@/lib/errors';
import { z } from 'zod';
type RouteContext = { params: Promise<{ venueId: string }> };
export const POST = route<[RouteContext]>(async (request, context) => {
  const actor = await requireRole('system_admin', 'admin', 'planner');
  const { venueId } = await context.params;
  if (!z.string().uuid().safeParse(venueId).success) throw notFound('式場が見つかりません');
  const { image } = await parseBody(request, hallPlanRequestSchema);
  const { localDB, workersAi } = await import('@/lib/d1/runtime');
  const { listVenueHalls } = await import('@/lib/d1/halls');
  // 扱えない式場は 403、無い式場は 404
  await listVenueHalls(await localDB(), actor, venueId);
  const ai = await workersAi();
  if (!ai) {
    if (demoLogin()) return ok(DEMO_HALL_PLAN);
    throw new ApiError('SERVICE_UNAVAILABLE', '図面の読み取りは現在利用できません');
  }
  try {
    return ok(await readHallPlan(ai, image));
  } catch (error) {
    // 図面の中身は出さない
    console.warn('[hall-plan] 読み取りに失敗しました', error instanceof Error ? error.message : '');
    throw new ApiError(
      'SERVICE_UNAVAILABLE',
      '図面を読み取れませんでした。少し待ってからもう一度お試しください',
    );
  }
});
