/**
 * PATCH  /api/venues/{venueId}/halls/{hallId}/panoramas/{panoramaId} … 地点の位置・高さなどの変更（#414）
 * DELETE 同上 … 写真の削除（つながりも消える）
 */
import { noContent, ok, parseBody, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { notFound } from '@/lib/errors';
import { hallPanoramaSchema } from '@/lib/validation';
import { z } from 'zod';
type RouteContext = { params: Promise<{ venueId: string; hallId: string; panoramaId: string }> };
async function target(context: RouteContext) {
  const actor = await requireRole('system_admin', 'admin', 'planner');
  const params = await context.params;
  const id = z.string().uuid();
  if (![params.venueId, params.hallId, params.panoramaId].every((v) => id.safeParse(v).success))
    throw notFound('写真が見つかりません');
  return { actor, ...params };
}
export const PATCH = route<[RouteContext]>(async (request, context) => {
  const { actor, venueId, hallId, panoramaId } = await target(context);
  const input = await parseBody(request, hallPanoramaSchema);
  const { localDB } = await import('@/lib/d1/runtime');
  const { updateHallPanorama } = await import('@/lib/d1/panoramas');
  return ok(await updateHallPanorama(await localDB(), actor, venueId, hallId, panoramaId, input));
});
export const DELETE = route<[RouteContext]>(async (_request, context) => {
  const { actor, venueId, hallId, panoramaId } = await target(context);
  const { localDB, localFiles } = await import('@/lib/d1/runtime');
  const { deleteHallPanorama } = await import('@/lib/d1/panoramas');
  await deleteHallPanorama(await localDB(), await localFiles(), actor, venueId, hallId, panoramaId);
  return noContent();
});
