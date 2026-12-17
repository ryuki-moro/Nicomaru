// 360度写真の本文検査（#640）。
import { describe, expect, it } from 'vitest';

import { readPanoramaWebp } from '@/lib/api/panorama-upload';
import { ApiError } from '@/lib/errors';
import { PANORAMA_MAX_BYTES } from '@/lib/panorama';

const chunk = (name: string, size: number) => {
  const bytes = new Uint8Array(8 + size + (size % 2));
  bytes.set([...name].map((c) => c.charCodeAt(0)));
  new DataView(bytes.buffer).setUint32(4, size, true);
  return bytes;
};
const webp = (...chunks: Uint8Array[]) => {
  const body = chunks.reduce((n, c) => n + c.length, 4);
  const bytes = new Uint8Array(8 + body);
  bytes.set([...'RIFF'].map((c) => c.charCodeAt(0)));
  new DataView(bytes.buffer).setUint32(4, body, true);
  bytes.set(
    [...'WEBP'].map((c) => c.charCodeAt(0)),
    8,
  );
  let at = 12;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.length;
  }
  return bytes;
};

const upload = (body: Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}) =>
  new Request('http://127.0.0.1:3104/api/venues/v/halls/h/panoramas', {
    method: 'POST',
    headers: { 'content-type': 'image/webp', ...headers },
    body,
  });

const reasonOf = async (request: Request) => {
  const error = await readPanoramaWebp(request).then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).status).toBe(400);
  expect((error as ApiError).details?.[0]?.field).toBe('file');
  return (error as ApiError).details?.[0]?.reason;
};

describe('readPanoramaWebp', () => {
  const image = webp(chunk('VP8 ', 11));

  it('content-length が上限を超えると本文を読まずに 400', async () => {
    const request = upload(image, { 'content-length': String(PANORAMA_MAX_BYTES + 1) });
    expect(await reasonOf(request)).toBe('写真は15MBまでにしてください');
    expect(request.bodyUsed).toBe(false);
  });

  it('content-type が image/webp でなければ 400', async () => {
    expect(await reasonOf(upload(image, { 'content-type': 'image/jpeg' }))).toBe(
      'WebP に変換した写真を送ってください',
    );
  });

  it('宣言がなくても本文が上限を超えれば 400', async () => {
    expect(await reasonOf(upload(new Uint8Array(PANORAMA_MAX_BYTES + 1)))).toBe(
      '写真は15MBまでにしてください',
    );
  });

  it('Exif・XMP つきの WebP は位置情報の案内で 400', async () => {
    const metadata = '撮影位置などの情報が残っています。画面から登録し直してください';
    expect(
      await reasonOf(upload(webp(chunk('VP8X', 10), chunk('VP8 ', 10), chunk('EXIF', 20)))),
    ).toBe(metadata);
    expect(
      await reasonOf(upload(webp(chunk('VP8X', 10), chunk('XMP ', 4), chunk('VP8 ', 10)))),
    ).toBe(metadata);
  });

  it('壊れた WebP は読み取れない案内で 400', async () => {
    expect(await reasonOf(upload(image.subarray(0, 25)))).toBe(
      'WebP の写真として読み取れませんでした',
    );
  });

  it('正しい WebP は本文のバイト列をそのまま返す', async () => {
    expect(await readPanoramaWebp(upload(image))).toEqual(image);
  });
});
