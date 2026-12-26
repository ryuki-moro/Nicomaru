// 会場を3Dで歩く試験表示（#440）の計算部分。
import { Euler, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';

import type { PanoramaHall } from '@/lib/d1/panoramas';
import { TABLE_TOP_M } from '@/lib/panorama';
import type { StagePin } from '@/lib/stage';
import {
  WALK_EYE_M,
  WALK_FOV_DEG,
  WALK_LABEL_MAX_VIEW_HEIGHT,
  WALK_LABEL_MAX_VIEW_WIDTH,
  WALK_LABEL_NEAR_M,
  WALK_MAX_DPR,
  WALK_MAX_FOV_DEG,
  WALK_MIN_HFOV_DEG,
  WALK_SPEED_MPS,
  WALK_WALL_MARGIN_M,
  clampToHall,
  createFpsMeter,
  hallToWorld,
  headingToYaw,
  isWalkDebug,
  isWalkEnabled,
  walkFovDeg,
  walkLabelScale,
  walkOverlay,
  walkStart,
  walkStep,
  worldToHall,
} from '@/lib/walkTour';

const hall: PanoramaHall = {
  id: 'h',
  name: '会場',
  hallShape: 'wide',
  widthM: 18,
  depthM: 12,
  takasagoX: 0.5,
  takasagoY: 0.12,
  splat: { url: '/api/halls/h/splat', sizeBytes: 1, alignment: null },
};

/** three のカメラ（rotation.order YXZ、yaw = rotation.y）が向く方向 */
const facing = (yaw: number) => new Vector3(0, 0, -1).applyEuler(new Euler(0, yaw, 0, 'YXZ'));

describe('座標の変換（demo/venue-360/README.md の式）', () => {
  it('会場図の (x, y) と高さは three の (x × 幅, 高さ, y × 奥行き)', () => {
    expect(hallToWorld({ x: 0.5, y: 0.12 }, hall, 1.2)).toEqual({ x: 9, y: 1.2, z: 1.44 });
    expect(worldToHall({ x: 9, z: 1.44 }, hall)).toEqual({ x: 0.5, y: 0.12 });
  });

  it('会場図の方位（上 = 0、時計回り）の向きにカメラが向く', () => {
    // 上（高砂、−Z）
    expect(facing(headingToYaw(0)).z).toBeCloseTo(-1);
    // 右（+X）
    expect(facing(headingToYaw(Math.PI / 2)).x).toBeCloseTo(1);
    // 左（−X）
    expect(facing(headingToYaw(-Math.PI / 2)).x).toBeCloseTo(-1);
  });
});

describe('歩く', () => {
  it('前へ進むと向いている方向へ、速さ × 時間だけ動く', () => {
    const from = { x: 9, y: WALK_EYE_M, z: 6 };
    const yaw = headingToYaw(Math.PI / 2);
    const to = walkStep(from, yaw, { forward: 1, right: 0 }, 1, hall);
    const dir = facing(yaw);
    expect(to.x - from.x).toBeCloseTo(dir.x * WALK_SPEED_MPS);
    expect(to.z - from.z).toBeCloseTo(dir.z * WALK_SPEED_MPS);
    expect(to.y).toBe(WALK_EYE_M);
  });

  it('横歩きは向きの右、斜めでも速さは変わらない', () => {
    const from = { x: 9, y: WALK_EYE_M, z: 6 };
    // 高砂を向いて右へ = +X
    const right = walkStep(from, 0, { forward: 0, right: 1 }, 1, hall);
    expect(right.x - from.x).toBeCloseTo(WALK_SPEED_MPS);
    expect(right.z).toBeCloseTo(from.z);
    const diagonal = walkStep(from, 0, { forward: 1, right: 1 }, 1, hall);
    expect(Math.hypot(diagonal.x - from.x, diagonal.z - from.z)).toBeCloseTo(WALK_SPEED_MPS);
  });

  it('会場の外へは出ない（壁から WALK_WALL_MARGIN_M 内側で止まる）', () => {
    const near = { x: 0.5, y: WALK_EYE_M, z: 0.5 };
    const out = walkStep(near, 0, { forward: 1, right: -1 }, 10, hall);
    expect(out.x).toBeCloseTo(WALK_WALL_MARGIN_M);
    expect(out.z).toBeCloseTo(WALK_WALL_MARGIN_M);
    const far = clampToHall({ x: 100, y: 1, z: 100 }, hall);
    expect(far).toEqual({ x: 18 - WALK_WALL_MARGIN_M, y: 1, z: 12 - WALK_WALL_MARGIN_M });
    // 狭すぎる会場は中央
    expect(clampToHall({ x: 5, y: 1, z: 5 }, { widthM: 0.5, depthM: 0.5 })).toEqual({
      x: 0.25,
      y: 1,
      z: 0.25,
    });
  });

  it('入力が無ければ動かない', () => {
    const from = { x: 3, y: WALK_EYE_M, z: 4 };
    expect(walkStep(from, 1, { forward: 0, right: 0 }, 1, hall)).toEqual(from);
  });
});

describe('歩き始め', () => {
  it('360度ビューの今の地点・向きから、目の高さで始める', () => {
    const start = walkStart(hall, { x: 0.5, y: 0.57, heading: 0.3 });
    expect(start.position).toEqual({ x: 9, y: WALK_EYE_M, z: 6.84 });
    expect(start.yaw).toBeCloseTo(-0.3);
  });

  it('地点が無ければ中央の後ろ寄りから高砂を向く', () => {
    const start = walkStart(hall, null);
    expect(start.position.x).toBe(9);
    expect(start.position.z).toBeGreaterThan(6);
    expect(facing(start.yaw).z).toBeCloseTo(-1);
  });
});

describe('重ねるもの', () => {
  const pins: StagePin[] = [
    {
      id: 'p1',
      kind: 'route',
      label: '<b>入場</b>',
      note: null,
      x: 0.5,
      y: 0.95,
      heightM: null,
      path: [
        [0.5, 0.95],
        [0.5, 0.2],
      ],
    },
    {
      id: 'p2',
      kind: 'flowers',
      label: '装花',
      note: null,
      x: 0.5,
      y: 0.12,
      heightM: 1.5,
      path: null,
    },
  ];

  it('卓名・高砂は会場図の位置の天板の上、ピンはその高さ（床なら少し浮かす）', () => {
    const { labels, routes } = walkOverlay(hall, {
      takasago: true,
      tables: [{ id: 't1', name: '松', x: 0.38, y: 0.4, guests: ['山田'] }],
      pins,
    });
    const byId = new Map(labels.map((l) => [l.id, l]));
    const takasago = byId.get('takasago')!;
    expect(takasago.position.x).toBeCloseTo(9);
    expect(takasago.position.z).toBeCloseTo(1.44);
    expect(takasago.position.y).toBeGreaterThan(TABLE_TOP_M);
    const table = byId.get('table:t1')!;
    expect(table).toMatchObject({ kind: 'table', title: '松', lines: ['山田'] });
    expect(table.position.x).toBeCloseTo(0.38 * 18);
    expect(table.position.z).toBeCloseTo(0.4 * 12);
    // 利用者の入力はそのままの文字（canvas に描く）
    expect(byId.get('pin:p1')).toMatchObject({ kind: 'pin', title: '<b>入場</b>' });
    expect(byId.get('pin:p1')!.position.y).toBeGreaterThan(0);
    expect(byId.get('pin:p2')!.position.y).toBe(1.5);
    // 入場ルートは床の上の線
    expect(routes).toHaveLength(1);
    expect(routes[0].points[0].x).toBeCloseTo(9);
    expect(routes[0].points[0].z).toBeCloseTo(0.95 * 12);
    expect(routes[0].points[1].z).toBeCloseTo(0.2 * 12);
    for (const p of routes[0].points) expect(p.y).toBeLessThan(0.1);
  });

  it('渡さなかったものは置かない', () => {
    expect(walkOverlay(hall, {})).toEqual({ labels: [], routes: [] });
  });
});

describe('名札の表示サイズの上限', () => {
  const desktop = { fovDeg: 70, aspect: 1.5 };
  const phone = { fovDeg: 70, aspect: 0.75 };
  const projectedRatio = (
    size: { width: number; height: number },
    depthM: number,
    viewport: { fovDeg: number; aspect: number },
  ) => {
    const k = walkLabelScale(size, depthM, viewport);
    const viewH = 2 * depthM * Math.tan(((viewport.fovDeg / 2) * Math.PI) / 180);
    const viewW = viewH * viewport.aspect;
    return { width: (size.width * k) / viewW, height: (size.height * k) / viewH };
  };

  it('十分遠い名札は等倍で、近い名札・視界端の浅い奥行きでは見かけの大きさが一定に抑えられる', () => {
    const table = { width: 0.9, height: 0.7 };
    expect(walkLabelScale(table, WALK_LABEL_NEAR_M + 2, desktop)).toBe(1);
    const atNear = projectedRatio(table, WALK_LABEL_NEAR_M, desktop);
    const atEdge = projectedRatio(table, 1.2, desktop);
    expect(atEdge.width).toBeCloseTo(atNear.width);
    expect(atEdge.height).toBeCloseTo(atNear.height);
    expect(walkLabelScale(table, 1.2, desktop)).toBeLessThan(1);
  });

  it('大きい名札や狭い画面でも、画面幅・高さの上限を超えない', () => {
    const tallTable = { width: 1.2, height: 2.5 };
    const ratioDesktop = projectedRatio(tallTable, 3, desktop);
    expect(ratioDesktop.height).toBeLessThanOrEqual(WALK_LABEL_MAX_VIEW_HEIGHT + 1e-9);
    expect(ratioDesktop.width).toBeLessThanOrEqual(WALK_LABEL_MAX_VIEW_WIDTH + 1e-9);

    const widePin = { width: 2.4, height: 0.6 };
    const ratioPhone = projectedRatio(widePin, 4, phone);
    expect(ratioPhone.width).toBeLessThanOrEqual(WALK_LABEL_MAX_VIEW_WIDTH + 1e-9);
    expect(ratioPhone.height).toBeLessThanOrEqual(WALK_LABEL_MAX_VIEW_HEIGHT + 1e-9);
  });

  it('カメラ背面（奥行き 0 以下）では 0 を返す', () => {
    expect(walkLabelScale({ width: 1, height: 1 }, 0, desktop)).toBe(0);
    expect(walkLabelScale({ width: 1, height: 1 }, -2, desktop)).toBe(0);
  });
});

describe('fps', () => {
  it('1秒ごとに、その間の平均 fps を返す', () => {
    const tick = createFpsMeter(1000);
    expect(tick(0)).toBeNull();
    let result: number | null = null;
    for (let i = 1; i <= 30; i++) result = tick((i * 1000) / 30) ?? result;
    expect(result).toBeCloseTo(30);
  });

  it('DPR の上限は既定で 2', () => {
    expect(WALK_MAX_DPR).toBe(2);
  });

  it('デバッグ用パラメータ（?debug=1）があるときだけ fps 表示を有効にする', () => {
    expect(isWalkDebug('')).toBe(false);
    expect(isWalkDebug('?layout=abc')).toBe(false);
    expect(isWalkDebug('?debug=0')).toBe(false);
    expect(isWalkDebug('?debug=true')).toBe(false);
    expect(isWalkDebug('?debug=1')).toBe(true);
    expect(isWalkDebug('?layout=abc&debug=1')).toBe(true);
  });
  it('横長の画面では縦の画角は既定のまま、縦長では横が狭くなりすぎないよう広げる', () => {
    const hfov = (aspect: number) =>
      2 *
      Math.atan(Math.tan(((walkFovDeg(aspect) / 2) * Math.PI) / 180) * aspect) *
      (180 / Math.PI);
    // PC（16:9・4:3）は既定の 70°
    expect(walkFovDeg(16 / 9)).toBe(WALK_FOV_DEG);
    expect(walkFovDeg(4 / 3)).toBe(WALK_FOV_DEG);
    // 少し縦長なら、横の画角がちょうど下限になる
    expect(hfov(0.8)).toBeCloseTo(WALK_MIN_HFOV_DEG);
    // スマホ縦持ち（375×812）は上限で止まるが、70° 固定より横に広く見える
    const phone = 375 / 812;
    expect(walkFovDeg(phone)).toBe(WALK_MAX_FOV_DEG);
    expect(hfov(phone)).toBeGreaterThan(55);
    // 縦横比が不正なら既定値
    expect(walkFovDeg(0)).toBe(WALK_FOV_DEG);
    expect(walkFovDeg(Number.NaN)).toBe(WALK_FOV_DEG);
  });
  it('3Dで歩くの入口は ?experimental=1 のときだけ出す', () => {
    expect(isWalkEnabled('')).toBe(false);
    expect(isWalkEnabled('?debug=1')).toBe(false);
    expect(isWalkEnabled('?experimental=0')).toBe(false);
    expect(isWalkEnabled('?experimental=1')).toBe(true);
    expect(isWalkEnabled('?layout=abc&experimental=1')).toBe(true);
  });
});
