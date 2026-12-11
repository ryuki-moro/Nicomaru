/**
 * GET /api/halls/{hallId}/panoramas/{panoramaId}/image?variant=… … 360度写真の配信（#414・#419）。
 * variant は照明の種類（省略すると通常照明）。
 * URL を権限にせず、そのたびにセッションと DB の所属（式場のスタッフ／会場の案件の新郎新婦）を確かめる。
 */
import { route } from '@/lib/api/route';
import { requireAppUser } from '@/lib/auth/session';
import { notFound } from '@/lib/errors';
import { PANORAMA_VARIANT_IDS } from '@/lib/panorama';
import { z } from 'zod';
type RouteContext = { params: Promise<{ hallId: string; panoramaId: string }> };
export const GET = route<[RouteContext]>(async (request, context) => {
  const user = await requireAppUser();
  const { hallId, panoramaId } = await context.params;
  const id = z.string().uuid();
  const variant = z
    .enum(PANORAMA_VARIANT_IDS)
    .safeParse(new URL(request.url).searchParams.get('variant') ?? 'normal');
  if (!id.safeParse(hallId).success || !id.safeParse(panoramaId).success || !variant.success)
    throw notFound();
  const { localDB, localFiles } = await import('@/lib/d1/runtime');
  const { panoramaImage } = await import('@/lib/d1/panoramas');
  return panoramaImage(await localDB(), await localFiles(), user, hallId, panoramaId, variant.data);
});
