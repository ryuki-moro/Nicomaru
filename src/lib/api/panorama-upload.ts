/**
 * 360度写真の登録・差し替え（#414・#419）で、本文の WebP を読む。
 * 本文は WebP そのもの（content-type: image/webp）。ブラウザーで縮小・再変換してから送る。
 * 位置情報が残らないよう、Exif・XMP を含む WebP は断る。
 */
import { badRequest } from '@/lib/errors';
import { PANORAMA_MAX_BYTES, inspectWebp } from '@/lib/panorama';

const tooLarge = () =>
  badRequest([
    { field: 'file', reason: `写真は${PANORAMA_MAX_BYTES / 1024 / 1024}MBまでにしてください` },
  ]);

export async function readPanoramaWebp(request: Request): Promise<Uint8Array> {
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
  return bytes;
}
