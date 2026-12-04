/** PATCH /api/venues/{venueId}/halls/{hallId} … 会場（ホール）の変更（#412）。全項目を送る。 */
import { ok, parseBody, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { notFound } from '@/lib/errors';
import { venueHallSchema } from '@/lib/validation';
import { z } from 'zod';
type RouteContext = { params: Promise<{ venueId: string; hallId: string }> };
export const PATCH = route<[RouteContext]>(async (request, context) => {
  const actor = await requireRole('system_admin', 'admin', 'planner');
  const { venueId, hallId } = await context.params;
  const id = z.string().uuid();
  if (!id.safeParse(venueId).success || !id.safeParse(hallId).success)
    throw notFound('会場が見つかりません');
  const input = await parseBody(request, venueHallSchema);
  const { localDB } = await import('@/lib/d1/runtime');
  const { updateVenueHall } = await import('@/lib/d1/halls');
  return ok(await updateVenueHall(await localDB(), actor, venueId, hallId, input));
});
