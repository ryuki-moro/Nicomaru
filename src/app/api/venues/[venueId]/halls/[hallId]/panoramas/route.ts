/**
 * POST /api/venues/{venueId}/halls/{hallId}/panoramas … 360度写真の登録（#414）。
 * 通常照明の写真1枚で地点を1つ作る。ほかの照明の写真は photos/{variant} で足す（#419）。
 */
import { ok, route } from '@/lib/api/route';
import { readPanoramaWebp } from '@/lib/api/panorama-upload';
import { requireRole } from '@/lib/auth/session';
import { notFound } from '@/lib/errors';
import { z } from 'zod';
type RouteContext = { params: Promise<{ venueId: string; hallId: string }> };
export const POST = route<[RouteContext]>(async (request, context) => {
  const actor = await requireRole('system_admin', 'admin', 'planner');
  const { venueId, hallId } = await context.params;
  const id = z.string().uuid();
  if (!id.safeParse(venueId).success || !id.safeParse(hallId).success)
    throw notFound('会場が見つかりません');
  const bytes = await readPanoramaWebp(request);
  const { localDB, localFiles } = await import('@/lib/d1/runtime');
  const { createHallPanorama } = await import('@/lib/d1/panoramas');
  return ok(
    await createHallPanorama(await localDB(), await localFiles(), actor, venueId, hallId, bytes),
    201,
  );
});
