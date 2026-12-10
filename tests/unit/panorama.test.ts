// 会場の360度写真の共通部分（#414・#419）。
import { describe, expect, it } from 'vitest';

import {
  PANORAMA_VARIANTS,
  autoLinks,
  bearing,
  distanceM,
  floorPointFromPanorama,
  inspectWebp,
  pickVariant,
  variantLabel,
  pointDirection,
  SEAT_VIEW_NEAR_M,
  seatViewStart,
  wrapAngle,
  yawOffsetFromTap,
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

describe('演出ピンの写真上の位置（#417）', () => {
  const at = { id: 'a', x: 0.5, y: 0.5 };
  it('床の点は下向き、高い点は上向きに写る', () => {
    // 前へ 0.25×16m=4m、カメラ 1.5m
    const floor = pointDirection({ ...at, heightM: 1.5 }, { x: 0.5, y: 0.25, heightM: 0 }, hall);
    expect(floor.yaw).toBeCloseTo(0);
    expect(floor.pitch).toBeCloseTo(-Math.atan(1.5 / 4));
    const screen = pointDirection({ ...at, heightM: 1.5 }, { x: 0.5, y: 0.25, heightM: 3.5 }, hall);
    expect(screen.pitch).toBeCloseTo(Math.atan(2 / 4));
  });

  it('写真で押した床の向きから、会場図の点へ戻せる', () => {
    const target = { x: 0.8, y: 0.7, heightM: 0 };
    const view = pointDirection({ ...at, heightM: 1.2 }, target, hall);
    const back = floorPointFromPanorama(at, 1.2, view, hall)!;
    expect(back.x).toBeCloseTo(0.8);
    expect(back.y).toBeCloseTo(0.7);
  });

  it('水平より上は床に届かないので null、会場の外は端へ寄せる', () => {
    expect(floorPointFromPanorama(at, 1.5, { yaw: 0, pitch: 0.2 }, hall)).toBeNull();
    // 真横へ遠く（ほぼ水平の下向き）
    const far = floorPointFromPanorama(at, 1.5, { yaw: Math.PI / 2, pitch: -0.02 }, hall)!;
    expect(far.x).toBe(1);
    expect(far.y).toBeCloseTo(0.5);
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

describe('pointDirection（卓の写真上の位置、#415）', () => {
  // 横 18m × 奥行き 12m。地点は中央、カメラ 1.2m
  const wide = {
    hallShape: 'wide' as const,
    widthM: 18,
    depthM: 12,
    takasagoX: 0.5,
    takasagoY: 0.12,
  };
  const at = { x: 0.5, y: 0.5, heightM: 1.2 };

  it('四方向の卓が 0・右90度・後ろ180度・左90度になる', () => {
    expect(pointDirection(at, { x: 0.5, y: 0.25 }, wide).yaw).toBeCloseTo(0);
    expect(pointDirection(at, { x: 0.75, y: 0.5 }, wide).yaw).toBeCloseTo(Math.PI / 2);
    expect(Math.abs(pointDirection(at, { x: 0.5, y: 0.75 }, wide).yaw)).toBeCloseTo(Math.PI);
    expect(pointDirection(at, { x: 0.25, y: 0.5 }, wide).yaw).toBeCloseTo(-Math.PI / 2);
  });

  it('yaw_offset を足し、-π〜π に収める', () => {
    expect(pointDirection(at, { x: 0.75, y: 0.5 }, wide, Math.PI).yaw).toBeCloseTo(-Math.PI / 2);
    expect(pointDirection(at, { x: 0.5, y: 0.25 }, wide, -Math.PI / 6).yaw).toBeCloseTo(
      -Math.PI / 6,
    );
  });

  it('卓の天板（0.75m）を見下ろす角度と実寸の距離を返す', () => {
    // 前へ 0.25 × 12m = 3m
    const d = pointDirection(at, { x: 0.5, y: 0.25 }, wide);
    expect(d.distanceM).toBeCloseTo(3);
    expect(d.pitch).toBeCloseTo(-Math.atan(0.45 / 3));
    expect(d.pitch).toBeLessThan(0);
  });

  it('真下付近は -90度に近づき、距離 0 は真下で向きは写真の中心', () => {
    expect(pointDirection(at, { x: 0.5, y: 0.5001 }, wide).pitch).toBeLessThan(-1.5);
    const same = pointDirection(at, { x: 0.5, y: 0.5 }, wide, 0.3);
    expect(same).toEqual({ yaw: 0.3, pitch: -Math.PI / 2, distanceM: 0 });
    // カメラが卓より低いときは見上げる
    expect(pointDirection({ ...at, heightM: 0.5 }, at, wide).pitch).toBeCloseTo(Math.PI / 2);
  });
});

describe('yawOffsetFromTap（高砂タップでの向き補正、#415）', () => {
  const wide = {
    hallShape: 'wide' as const,
    widthM: 18,
    depthM: 12,
    takasagoX: 0.5,
    takasagoY: 0.12,
  };

  it('高砂の真正面から写真の中心でタップすれば 0、右30度なら +30度', () => {
    expect(yawOffsetFromTap({ x: 0.5, y: 0.57 }, wide, 0)).toBeCloseTo(0);
    expect(yawOffsetFromTap({ x: 0.5, y: 0.57 }, wide, Math.PI / 6)).toBeCloseTo(Math.PI / 6);
  });

  it('求めた yaw_offset で高砂の位置を計算すると、タップした向きに戻る', () => {
    const from = { x: 0.16, y: 0.9, heightM: 1.2 };
    for (const tapped of [-3, -1, 0.4, 2.9]) {
      const offset = yawOffsetFromTap(from, wide, tapped)!;
      expect(offset).toBeGreaterThanOrEqual(-Math.PI);
      expect(offset).toBeLessThan(Math.PI);
      expect(pointDirection(from, { x: 0.5, y: 0.12 }, wide, offset).yaw).toBeCloseTo(tapped);
    }
  });

  it('高砂の上の地点は向きが決まらないので null', () => {
    expect(yawOffsetFromTap({ x: 0.5, y: 0.12 }, wide, 1)).toBeNull();
  });
});

describe('wrapAngle', () => {
  it('-π 以上 π 未満に揃える', () => {
    expect(wrapAngle(Math.PI)).toBeCloseTo(-Math.PI);
    expect(wrapAngle(3 * Math.PI + 0.5)).toBeCloseTo(-Math.PI + 0.5);
    expect(wrapAngle(-0.5)).toBeCloseTo(-0.5);
  });
});

describe('seatViewStart（この席からの眺め、#416）', () => {
  const points = [
    { id: 'front', x: 0.5, y: 0.25 },
    { id: 'rear', x: 0.5, y: 0.9 },
    { id: 'side', x: 0.9, y: 0.5 },
  ];

  it('実寸でいちばん近い地点を選び、そこから高砂を向く', () => {
    // 卓 (0.7, 0.5): side まで 0.2×10m=2m、front まで √(2²+4²)m
    const start = seatViewStart({ x: 0.7, y: 0.5 }, points, hall)!;
    expect(start.panorama.id).toBe('side');
    expect(start.distanceM).toBeCloseTo(2);
    expect(start.approximate).toBe(false);
    // side (9m, 8m) から高砂 (5m, 0.8m): dx=-4, dy=-7.2
    expect(start.yaw).toBeCloseTo(Math.atan2(-4, 7.2));
  });

  it('割合ではなく実寸で比べる', () => {
    // 割合では front が近い（0.25 対 0.35）が、実寸では side が近い（3.5m 対 約4m）
    const start = seatViewStart({ x: 0.55, y: 0.5 }, points, hall)!;
    expect(start.panorama.id).toBe('side');
  });

  it(`${SEAT_VIEW_NEAR_M}m より遠いと目安にする（ちょうどは目安にしない）`, () => {
    expect(seatViewStart({ x: 0.1, y: 0.5 }, points, hall)!.approximate).toBe(true);
    const exact = seatViewStart({ x: 0.5, y: 0.25 + SEAT_VIEW_NEAR_M / 16 }, points, hall)!;
    expect(exact.distanceM).toBeCloseTo(SEAT_VIEW_NEAR_M);
    expect(exact.approximate).toBe(false);
  });

  it('同じ距離なら先の地点。地点が高砂と同じ位置なら向きは 0。地点が無ければ null', () => {
    const tie = [
      { id: 'a', x: 0.25, y: 0.5 },
      { id: 'b', x: 0.75, y: 0.5 },
    ];
    expect(seatViewStart({ x: 0.5, y: 0.5 }, tie, hall)!.panorama.id).toBe('a');
    const onStage = [{ id: 's', x: hall.takasagoX, y: hall.takasagoY }];
    expect(seatViewStart({ x: 0.5, y: 0.1 }, onStage, hall)!.yaw).toBe(0);
    expect(seatViewStart({ x: 0.5, y: 0.5 }, [], hall)).toBeNull();
  });
});
