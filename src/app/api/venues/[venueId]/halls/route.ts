/** POST /api/venues/{venueId}/halls … 会場（ホール）の登録（#412）。system_admin と、その式場の admin・planner。 */
import { ok, parseBody, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { notFound } from '@/lib/errors';
import { venueHallSchema } from '@/lib/validation';
import { z } from 'zod';
type RouteContext = { params: Promise<{ venueId: string }> };
export const POST = route<[RouteContext]>(async (request, context) => {
  const actor = await requireRole('system_admin', 'admin', 'planner');
  const { venueId } = await context.params;
  if (!z.string().uuid().safeParse(venueId).success) throw notFound('式場が見つかりません');
  const input = await parseBody(request, venueHallSchema);
  const { localDB } = await import('@/lib/d1/runtime');
  const { createVenueHall } = await import('@/lib/d1/halls');
  return ok(await createVenueHall(await localDB(), actor, venueId, input), 201);
});
