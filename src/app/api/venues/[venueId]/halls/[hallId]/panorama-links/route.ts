/** PUT /api/venues/{venueId}/halls/{hallId}/panorama-links … 地点間のつながりを置き換える（#414） */
import { ok, parseBody, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { notFound } from '@/lib/errors';
import { hallPanoramaLinksSchema } from '@/lib/validation';
import { z } from 'zod';
type RouteContext = { params: Promise<{ venueId: string; hallId: string }> };
export const PUT = route<[RouteContext]>(async (request, context) => {
  const actor = await requireRole('system_admin', 'admin', 'planner');
  const { venueId, hallId } = await context.params;
  const id = z.string().uuid();
  if (!id.safeParse(venueId).success || !id.safeParse(hallId).success)
    throw notFound('会場が見つかりません');
  const { links } = await parseBody(request, hallPanoramaLinksSchema);
  const { localDB } = await import('@/lib/d1/runtime');
  const { saveHallPanoramaLinks } = await import('@/lib/d1/panoramas');
  return ok({
    links: await saveHallPanoramaLinks(await localDB(), actor, venueId, hallId, links),
  });
});
