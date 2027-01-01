/**
 * 会場の3D（splat）を会場図に合わせる計算（#965）。three を読み込まずに試せるよう、計算だけを置く。
 *
 * スキャンした3Dは向き・縮尺・原点がばらばらなので、3Dと会場図の同じ場所を2〜3点選んでもらい、
 * three の座標 (X, 高さ, Z) = (x × width_m, h, y × depth_m)（demo/venue-360/README.md）へ移す変換を求める。
 *   移した点 = scale × 縦軸まわりの yaw 回転 × （flip なら X 軸まわりの180度回転）× 元の点 ＋ (x, y, z)
 * 高さは点から決まらないので、床の高さ（floorLevel）が 0 になるように y を決める。
 */
export interface SplatAlignment {
  /** 上下が逆さまの3Dを起こす */
  flip: boolean;
  /** three の rotation.y（ラジアン） */
  yaw: number;
  scale: number;
  x: number;
  y: number;
  z: number;
}

/** 真上から見た点。3D側は起こしたあと（flip 適用後）の座標、会場図側は m */
export interface GroundPoint {
  x: number;
  z: number;
}

/** 会場図の点がこれより近いと、タップの少しのずれで向きと縮尺が大きく狂う（m） */
export const ALIGN_MIN_SPREAD_M = 1;

/**
 * 同じ番号どうしの点が重なる向き・縮尺・位置を最小二乗で求める（2点ならぴったり重なる）。
 * 点が足りない・近すぎるときは null。errorM は合わせたあとのずれの最大（m）。
 */
export function solveSplatAlignment(
  splat: GroundPoint[],
  hall: GroundPoint[],
  floor: number,
  flip: boolean,
): { alignment: SplatAlignment; errorM: number } | null {
  const n = Math.min(splat.length, hall.length);
  if (n < 2) return null;
  const mean = (points: GroundPoint[]) => ({
    x: points.slice(0, n).reduce((sum, p) => sum + p.x, 0) / n,
    z: points.slice(0, n).reduce((sum, p) => sum + p.z, 0) / n,
  });
  const from = mean(splat);
  const to = mean(hall);
  let dot = 0;
  let cross = 0;
  let size = 0;
  let spread = 0;
  for (let i = 0; i < n; i++) {
    const [ax, az] = [splat[i].x - from.x, splat[i].z - from.z];
    const [bx, bz] = [hall[i].x - to.x, hall[i].z - to.z];
    dot += ax * bx + az * bz;
    cross += az * bx - ax * bz;
    size += ax * ax + az * az;
    spread = Math.max(spread, 2 * Math.hypot(bx, bz));
  }
  const scale = Math.hypot(dot, cross) / size;
  if (spread < ALIGN_MIN_SPREAD_M || !Number.isFinite(scale) || scale === 0) return null;
  const yaw = Math.atan2(cross, dot);
  const turn = (p: GroundPoint) => ({
    x: scale * (Math.cos(yaw) * p.x + Math.sin(yaw) * p.z),
    z: scale * (-Math.sin(yaw) * p.x + Math.cos(yaw) * p.z),
  });
  const center = turn(from);
  const alignment = {
    flip,
    yaw,
    scale,
    x: to.x - center.x,
    y: -scale * floor,
    z: to.z - center.z,
  };
  const errorM = Math.max(
    ...splat.slice(0, n).map((p, i) => {
      const q = turn(p);
      return Math.hypot(q.x + alignment.x - hall[i].x, q.z + alignment.z - hall[i].z);
    }),
  );
  return { alignment, errorM };
}

/** 値を小さい順に並べたときの割合 q（0〜1）の位置の値。まばらな外れ値を除いた範囲を見るのに使う */
export function quantile(values: Float32Array, q: number): number {
  const sorted = values.slice().sort();
  return sorted[Math.round((sorted.length - 1) * q)];
}

/**
 * 床の高さ。点の水平さ（weights）を高さごとに足し、下半分でいちばん多いところを床とみなす。
 * 卓の天板や床下のノイズは床より点が少ないので選ばれない（デモ会場では床が26%、次の天板が4%）。
 */
export function floorLevel(heights: Float32Array, weights: Float32Array): number {
  const low = quantile(heights, 0.005);
  const high = quantile(heights, 0.995);
  const BINS = 200;
  const bin = (high - low) / BINS;
  const sums = new Float64Array(BINS / 2);
  heights.forEach((h, i) => {
    const at = Math.floor((h - low) / bin);
    if (at >= 0 && at < sums.length) sums[at] += weights[i];
  });
  return low + (sums.indexOf(Math.max(...sums)) + 0.5) * bin;
}
