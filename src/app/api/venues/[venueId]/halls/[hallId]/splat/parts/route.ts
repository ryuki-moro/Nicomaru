/**
 * PUT /api/venues/{venueId}/halls/{hallId}/splat/parts?splatId=&uploadId=&partNumber=
 * … 3D再構成（SPZ）の一部分を受け取る（#964）。本文は SPLAT_PART_BYTES までのバイト列
 */
import { ok, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { badRequest, notFound } from '@/lib/errors';
import { SPLAT_PART_BYTES, SPLAT_TOO_LARGE } from '@/lib/splat';
import { hallSplatPartSchema, toErrorDetails } from '@/lib/validation';
import { z } from 'zod';
type RouteContext = { params: Promise<{ venueId: string; hallId: string }> };
export const PUT = route<[RouteContext]>(async (request, context) => {
  const actor = await requireRole('system_admin', 'admin', 'planner');
  const { venueId, hallId } = await context.params;
  const id = z.string().uuid();
  if (!id.safeParse(venueId).success || !id.safeParse(hallId).success)
    throw notFound('会場が見つかりません');
  const query = hallSplatPartSchema.safeParse(
    Object.fromEntries(new URL(request.url).searchParams),
  );
  if (!query.success) throw badRequest(toErrorDetails(query.error));
  // 本文を読み込む前に、宣言サイズで明らかな超過を弾く
  if (Number(request.headers.get('content-length') ?? '0') > SPLAT_PART_BYTES)
    throw badRequest([{ field: 'file', reason: SPLAT_TOO_LARGE }]);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > SPLAT_PART_BYTES)
    throw badRequest([{ field: 'file', reason: SPLAT_TOO_LARGE }]);
  const { localDB, localFiles } = await import('@/lib/d1/runtime');
  const { uploadHallSplatPart } = await import('@/lib/d1/panoramas');
  return ok(
    await uploadHallSplatPart(
      await localDB(),
      await localFiles(),
      actor,
      venueId,
      hallId,
      query.data,
      bytes,
    ),
  );
});
