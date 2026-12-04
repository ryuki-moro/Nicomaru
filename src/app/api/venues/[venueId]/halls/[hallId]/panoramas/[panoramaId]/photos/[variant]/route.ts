/**
 * PUT    /api/venues/{venueId}/halls/{hallId}/panoramas/{panoramaId}/photos/{variant}
 *        … 地点に照明（variant）の写真を登録する。あれば差し替える（#419）。本文は WebP そのもの
 * DELETE 同上 … その照明の写真を消す。地点の最後の1枚は消さない
 */
import { ok, route } from '@/lib/api/route';
import { readPanoramaWebp } from '@/lib/api/panorama-upload';
import { requireRole } from '@/lib/auth/session';
import { notFound } from '@/lib/errors';
import { PANORAMA_VARIANT_IDS } from '@/lib/panorama';
import { z } from 'zod';
type RouteContext = {
  params: Promise<{ venueId: string; hallId: string; panoramaId: string; variant: string }>;
};
async function target(context: RouteContext) {
  const actor = await requireRole('system_admin', 'admin', 'planner');
  const params = await context.params;
  const id = z.string().uuid();
  const variant = z.enum(PANORAMA_VARIANT_IDS).safeParse(params.variant);
  if (
    !variant.success ||
    ![params.venueId, params.hallId, params.panoramaId].every((v) => id.safeParse(v).success)
  )
    throw notFound('写真が見つかりません');
  return { actor, ...params, variant: variant.data };
}
export const PUT = route<[RouteContext]>(async (request, context) => {
  const { actor, venueId, hallId, panoramaId, variant } = await target(context);
  const bytes = await readPanoramaWebp(request);
  const { localDB, localFiles } = await import('@/lib/d1/runtime');
  const { putHallPanoramaPhoto } = await import('@/lib/d1/panoramas');
  return ok(
    await putHallPanoramaPhoto(
      await localDB(),
      await localFiles(),
      actor,
      venueId,
      hallId,
      panoramaId,
      variant,
      bytes,
    ),
  );
});
export const DELETE = route<[RouteContext]>(async (_request, context) => {
  const { actor, venueId, hallId, panoramaId, variant } = await target(context);
  const { localDB, localFiles } = await import('@/lib/d1/runtime');
  const { deleteHallPanoramaPhoto } = await import('@/lib/d1/panoramas');
  return ok(
    await deleteHallPanoramaPhoto(
      await localDB(),
      await localFiles(),
      actor,
      venueId,
      hallId,
      panoramaId,
      variant,
    ),
  );
});
