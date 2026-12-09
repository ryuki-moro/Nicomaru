/**
 * GET /api/halls/{hallId}/splat … 会場の3D再構成（Gaussian splat、SPZ）の配信（#440）。
 * 写真の配信（panoramas/{id}/image）と同じく、URL を権限にせず、そのたびにセッションと DB の所属
 * （式場のスタッフ／会場の案件の新郎新婦）を確かめる。本体は R2 からストリームで返す。
 */
import { route } from '@/lib/api/route';
import { requireAppUser } from '@/lib/auth/session';
import { notFound } from '@/lib/errors';
import { z } from 'zod';
type RouteContext = { params: Promise<{ hallId: string }> };
export const GET = route<[RouteContext]>(async (_request, context) => {
  const user = await requireAppUser();
  const { hallId } = await context.params;
  if (!z.string().uuid().safeParse(hallId).success) throw notFound();
  const { localDB, localFiles } = await import('@/lib/d1/runtime');
  const { hallSplat } = await import('@/lib/d1/panoramas');
  return hallSplat(await localDB(), await localFiles(), user, hallId);
});
