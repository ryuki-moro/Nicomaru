/**
 * POST /api/venues/{venueId}/halls/{hallId}/panoramas … 360度写真の登録（#414）。
 * 本文は WebP そのもの（content-type: image/webp）。ブラウザーで縮小・再変換してから送る。
 * 位置情報が残らないよう、Exif・XMP を含む WebP は断る。
 */
import { ok, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { badRequest, notFound } from '@/lib/errors';
import { PANORAMA_MAX_BYTES, inspectWebp } from '@/lib/panorama';
import { z } from 'zod';
type RouteContext = { params: Promise<{ venueId: string; hallId: string }> };
const tooLarge = () =>
  badRequest([
    { field: 'file', reason: `写真は${PANORAMA_MAX_BYTES / 1024 / 1024}MBまでにしてください` },
  ]);
export const POST = route<[RouteContext]>(async (request, context) => {
  const actor = await requireRole('system_admin', 'admin', 'planner');
  const { venueId, hallId } = await context.params;
  const id = z.string().uuid();
  if (!id.safeParse(venueId).success || !id.safeParse(hallId).success)
    throw notFound('会場が見つかりません');
  // 本文を読み込む前に、宣言サイズで明らかな超過を弾く
  if (Number(request.headers.get('content-length') ?? '0') > PANORAMA_MAX_BYTES) throw tooLarge();
  if (request.headers.get('content-type') !== 'image/webp')
    throw badRequest([{ field: 'file', reason: 'WebP に変換した写真を送ってください' }]);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > PANORAMA_MAX_BYTES) throw tooLarge();
  const kind = inspectWebp(bytes);
  if (kind !== 'ok')
    throw badRequest([
      {
        field: 'file',
        reason:
          kind === 'metadata'
            ? '撮影位置などの情報が残っています。画面から登録し直してください'
            : 'WebP の写真として読み取れませんでした',
      },
    ]);
  const { localDB, localFiles } = await import('@/lib/d1/runtime');
  const { createHallPanorama } = await import('@/lib/d1/panoramas');
  return ok(
    await createHallPanorama(await localDB(), await localFiles(), actor, venueId, hallId, bytes),
    201,
  );
});
