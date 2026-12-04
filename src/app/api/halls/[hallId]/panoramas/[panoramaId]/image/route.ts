/**
 * GET /api/halls/{hallId}/panoramas/{panoramaId}/image … 360度写真の配信（#414）。
 * URL を権限にせず、そのたびにセッションと DB の所属（式場のスタッフ／会場の案件の新郎新婦）を確かめる。
 */
import { route } from '@/lib/api/route';
import { requireAppUser } from '@/lib/auth/session';
import { notFound } from '@/lib/errors';
import { z } from 'zod';
type RouteContext = { params: Promise<{ hallId: string; panoramaId: string }> };
export const GET = route<[RouteContext]>(async (_request, context) => {
  const user = await requireAppUser();
  const { hallId, panoramaId } = await context.params;
  const id = z.string().uuid();
  if (!id.safeParse(hallId).success || !id.safeParse(panoramaId).success) throw notFound();
  const { localDB, localFiles } = await import('@/lib/d1/runtime');
  const { panoramaImage } = await import('@/lib/d1/panoramas');
  return panoramaImage(await localDB(), await localFiles(), user, hallId, panoramaId);
});
