/**
 * PUT /api/venues/{venueId}/halls/{hallId}/splat/alignment
 * … 会場の3Dを会場図に合わせた向き・縮尺・位置の保存（#965）
 */
import { ok, parseBody, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { notFound } from '@/lib/errors';
import { hallSplatAlignmentSchema } from '@/lib/validation';
import { z } from 'zod';
type RouteContext = { params: Promise<{ venueId: string; hallId: string }> };
export const PUT = route<[RouteContext]>(async (request, context) => {
  const actor = await requireRole('system_admin', 'admin', 'planner');
  const { venueId, hallId } = await context.params;
  const id = z.string().uuid();
  if (!id.safeParse(venueId).success || !id.safeParse(hallId).success)
    throw notFound('会場が見つかりません');
  const alignment = await parseBody(request, hallSplatAlignmentSchema);
  const { localDB } = await import('@/lib/d1/runtime');
  const { setHallSplatAlignment } = await import('@/lib/d1/panoramas');
  return ok(await setHallSplatAlignment(await localDB(), actor, venueId, hallId, alignment));
});
