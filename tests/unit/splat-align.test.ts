// 会場の3Dを会場図に合わせる計算（#965）。
import { Object3D, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';

import { placeSplat } from '@/components/venue/walk/placeSplat';
import { type SplatAlignment, floorLevel, solveSplatAlignment } from '@/lib/splatAlign';

/** 会場（three の座標、m）の離れた3か所 */
const corners = [new Vector3(0, 0, 0), new Vector3(18, 0, 0), new Vector3(18, 0, 12)];
const ground = (p: Vector3) => ({ x: p.x, z: p.z });

/** 会場の点を、置き方 a で元に戻る「ずれた3D」の中の点にする */
function scanned(a: SplatAlignment, point: Vector3) {
  const object = new Object3D();
  placeSplat(object, a);
  return object.worldToLocal(point.clone());
}
/** 真上から見た3D側の点（起こしたあと） */
const seen = (p: Vector3, flip: boolean) => ({ x: p.x, z: flip ? -p.z : p.z });

describe('solveSplatAlignment', () => {
  for (const flip of [false, true])
    for (const count of [2, 3])
      it(`向き・縮尺・位置をずらした3Dが${count}点で会場図に戻る（上下反転 ${flip}）`, () => {
        const truth = { flip, yaw: 2.1, scale: 0.37, x: 5, y: 0.8, z: -3 };
        const points = corners.slice(0, count).map((p) => scanned(truth, p));
        const floor = flip ? -points[0].y : points[0].y;
        const solved = solveSplatAlignment(
          points.map((p) => seen(p, flip)),
          corners.map(ground),
          floor,
          flip,
        )!;
        expect(solved.errorM).toBeLessThan(1e-9);
        // 選んでいない場所（卓の上）も、高さも含めて元の位置に戻る
        const object = new Object3D();
        placeSplat(object, solved.alignment);
        const table = new Vector3(4.5, 0.75, 8);
        expect(object.localToWorld(scanned(truth, table)).distanceTo(table)).toBeLessThan(1e-9);
      });

  it('3点目がずれていれば、残るずれを返す', () => {
    const hall = [...corners.slice(0, 2), new Vector3(18, 0, 13)].map(ground);
    const { errorM } = solveSplatAlignment(corners.map(ground), hall, 0, false)!;
    expect(errorM).toBeGreaterThan(0.2);
    expect(errorM).toBeLessThan(1);
  });

  it('点が足りない・近すぎる・重なっているときは求めない', () => {
    const [a, b] = corners.map(ground);
    expect(solveSplatAlignment([a], [a, b], 0, false)).toBeNull();
    expect(solveSplatAlignment([a, b], [a, { x: 0.5, z: 0 }], 0, false)).toBeNull();
    expect(solveSplatAlignment([a, a], [a, b], 0, false)).toBeNull();
  });
});

describe('floorLevel', () => {
  it('水平な点がいちばん多い、下半分の高さを床とする', () => {
    // 床下のノイズ・床・卓の周り（点は多いが水平でない）・天井（床より多いが上半分）
    const layers = [
      { y: -0.4, n: 20, w: 0.01 },
      { y: 0, n: 500, w: 1 },
      { y: 0.75, n: 800, w: 0.2 },
      { y: 4, n: 500, w: 2 },
    ];
    const heights = Float32Array.from(layers.flatMap((l) => Array(l.n).fill(l.y)));
    const weights = Float32Array.from(layers.flatMap((l) => Array(l.n).fill(l.w)));
    expect(Math.abs(floorLevel(heights, weights))).toBeLessThan(0.03);
  });
});
