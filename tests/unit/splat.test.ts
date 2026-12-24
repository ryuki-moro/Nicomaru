// 会場の3D再構成（SPZ）の形式の見分け（#964）。
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { isSpz } from '@/lib/splat';

const check = (bytes: Uint8Array) => isSpz(new Blob([new Uint8Array(bytes)]).stream());

describe('isSpz', () => {
  it('実物の SPZ を見分ける', async () => {
    expect(await check(readFileSync('demo/venue-360/venue.spz'))).toBe(true);
  });

  it('中身が違う gzip・壊れた gzip・別の形式・空は SPZ としない', async () => {
    expect(await check(gzipSync('ply\nformat binary'))).toBe(false);
    expect(await check(gzipSync(''))).toBe(false);
    expect(await check(new Uint8Array([0x1f, 0x8b, 1, 2, 3, 4]))).toBe(false);
    expect(await check(Buffer.from('ply\nformat binary'))).toBe(false);
    expect(await check(new Uint8Array())).toBe(false);
  });
});
