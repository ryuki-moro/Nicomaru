// 会場の360度写真の共通部分（#414・#419）。
import { describe, expect, it } from 'vitest';

import {
  PANORAMA_VARIANTS,
  autoLinks,
  bearing,
  distanceM,
  inspectWebp,
  pickVariant,
  variantLabel,
} from '@/lib/panorama';

const hall = {
  hallShape: 'tall' as const,
  widthM: 10,
  depthM: 16,
  takasagoX: 0.5,
  takasagoY: 0.05,
};

describe('向きと距離', () => {
  it('会場図の上が 0、右回りが正、実寸の縦横比で計算する', () => {
    const at = { id: 'a', x: 0.5, y: 0.5 };
    expect(bearing(at, { id: 'b', x: 0.5, y: 0.1 }, hall)).toBeCloseTo(0);
    expect(bearing(at, { id: 'b', x: 0.9, y: 0.5 }, hall)).toBeCloseTo(Math.PI / 2);
    expect(bearing(at, { id: 'b', x: 0.1, y: 0.5 }, hall)).toBeCloseTo(-Math.PI / 2);
    // 横 0.1×10m=1m、縦 0.1×16m=1.6m
    expect(bearing(at, { id: 'b', x: 0.6, y: 0.4 }, hall)).toBeCloseTo(Math.atan2(1, 1.6));
    expect(distanceM(at, { id: 'b', x: 0.6, y: 0.4 }, hall)).toBeCloseTo(Math.hypot(1, 1.6));
  });
});

describe('autoLinks', () => {
  it('全地点を行き来できるようにし、遠い地点同士は直接つながない', () => {
    // 縦一列の4地点。端から端（a–d）はつながず、隣どうしと1つ飛ばしまで
    const points = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, x: 0.5, y: 0.1 + i * 0.25 }));
    const links = autoLinks(points, hall);
    expect(links).toContainEqual(['a', 'b']);
    expect(links).toContainEqual(['b', 'c']);
    expect(links).toContainEqual(['c', 'd']);
    expect(links).not.toContainEqual(['a', 'd']);
    for (const [from, to] of links) expect(from < to).toBe(true);
  });

  it('地点が1つ以下ならつながりは無い', () => {
    expect(autoLinks([], hall)).toEqual([]);
    expect(autoLinks([{ id: 'a', x: 0.5, y: 0.5 }], hall)).toEqual([]);
  });
});

describe('inspectWebp', () => {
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

  it('画像だけの WebP は通す', () => {
    expect(inspectWebp(webp(chunk('VP8 ', 11)))).toBe('ok');
  });
  it('Exif・XMP があれば断る', () => {
    expect(inspectWebp(webp(chunk('VP8X', 10), chunk('VP8 ', 10), chunk('EXIF', 20)))).toBe(
      'metadata',
    );
    expect(inspectWebp(webp(chunk('VP8X', 10), chunk('XMP ', 4), chunk('VP8 ', 10)))).toBe(
      'metadata',
    );
  });
  it('WebP でないもの・途中で切れたものは断る', () => {
    expect(inspectWebp(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe(
      'invalid',
    );
    expect(inspectWebp(webp(chunk('VP8 ', 10)).subarray(0, 25))).toBe('invalid');
    // 画像のチャンクが無い
    expect(inspectWebp(webp(chunk('JUNK', 0)))).toBe('invalid');
  });
});

describe('照明の種類（#419）', () => {
  it('通常・披露宴・暗転の順で、表示名を持つ', () => {
    expect(PANORAMA_VARIANTS.map((v) => v.id)).toEqual(['normal', 'reception', 'dark']);
    expect(variantLabel('reception')).toBe('披露宴');
  });

  it('選んだ照明が地点に無ければ、地点の最初の写真にする', () => {
    expect(pickVariant(['normal', 'reception'], 'reception')).toBe('reception');
    expect(pickVariant(['normal'], 'reception')).toBe('normal');
    expect(pickVariant(['reception', 'dark'], 'normal')).toBe('reception');
  });
});
