/**
 * /api/venues/{venueId}/halls/{hallId}/splat … 会場の3D再構成（SPZ）の登録（#964）。
 *   POST   登録を始める。返した splatId・uploadId で parts へ順に送る
 *   PUT    送り終えた部分をつないで会場に結び付ける（前のものは差し替える）
 *   DELETE 会場から外して消す
 */
import { noContent, ok, parseBody, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { notFound } from '@/lib/errors';
import { hallSplatCompleteSchema } from '@/lib/validation';
import { z } from 'zod';
type RouteContext = { params: Promise<{ venueId: string; hallId: string }> };

async function target(context: RouteContext) {
  const actor = await requireRole('system_admin', 'admin', 'planner');
  const { venueId, hallId } = await context.params;
  const id = z.string().uuid();
  if (!id.safeParse(venueId).success || !id.safeParse(hallId).success)
    throw notFound('会場が見つかりません');
  return { actor, venueId, hallId };
}

async function storage() {
  const { localDB, localFiles } = await import('@/lib/d1/runtime');
  return [await localDB(), await localFiles()] as const;
}

export const POST = route<[RouteContext]>(async (_request, context) => {
  const { actor, venueId, hallId } = await target(context);
  const { startHallSplat } = await import('@/lib/d1/panoramas');
  return ok(await startHallSplat(...(await storage()), actor, venueId, hallId), 201);
});

export const PUT = route<[RouteContext]>(async (request, context) => {
  const { actor, venueId, hallId } = await target(context);
  const input = await parseBody(request, hallSplatCompleteSchema);
  const { completeHallSplat } = await import('@/lib/d1/panoramas');
  return ok(await completeHallSplat(...(await storage()), actor, venueId, hallId, input));
});

export const DELETE = route<[RouteContext]>(async (_request, context) => {
  const { actor, venueId, hallId } = await target(context);
  const { deleteHallSplat } = await import('@/lib/d1/panoramas');
  await deleteHallSplat(...(await storage()), actor, venueId, hallId);
  return noContent();
});
