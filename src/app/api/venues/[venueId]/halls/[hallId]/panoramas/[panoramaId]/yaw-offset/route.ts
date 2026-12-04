/**
 * PUT /api/venues/{venueId}/halls/{hallId}/panoramas/{panoramaId}/yaw-offset
 * … 写真の向きのずれ（yaw_offset）の保存（#415）。写真の中の高砂をタップして求めた値を送る
 */
import { ok, parseBody, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { notFound } from '@/lib/errors';
import { hallPanoramaYawSchema } from '@/lib/validation';
import { z } from 'zod';
type RouteContext = { params: Promise<{ venueId: string; hallId: string; panoramaId: string }> };
export const PUT = route<[RouteContext]>(async (request, context) => {
  const actor = await requireRole('system_admin', 'admin', 'planner');
  const { venueId, hallId, panoramaId } = await context.params;
  const id = z.string().uuid();
  if (![venueId, hallId, panoramaId].every((v) => id.safeParse(v).success))
    throw notFound('写真が見つかりません');
  const { yawOffset } = await parseBody(request, hallPanoramaYawSchema);
  const { localDB } = await import('@/lib/d1/runtime');
  const { setHallPanoramaYaw } = await import('@/lib/d1/panoramas');
  return ok(
    await setHallPanoramaYaw(await localDB(), actor, venueId, hallId, panoramaId, yawOffset),
  );
});
