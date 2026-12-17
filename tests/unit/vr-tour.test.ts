// VRゴーグルで会場の360度写真を見る（#438）の計算部分。
import { Euler, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';

import type { HallPanorama, PanoramaTourData } from '@/lib/d1/panoramas';
import { bearing, pointDirection, wrapAngle } from '@/lib/panorama';
import type { StagePin } from '@/lib/stage';
import {
  VR_LINK_PITCH,
  directionAngles,
  isVrSupported,
  pickLink,
  sphereDirection,
  vrOverlay,
  worldRotationY,
} from '@/lib/vrTour';

const hall = {
  id: 'h',
  name: '会場',
  hallShape: 'wide' as const,
  widthM: 18,
  depthM: 12,
  takasagoX: 0.5,
  takasagoY: 0.12,
  splat: null,
};
const point = (id: string, x: number, y: number, yawOffset = 0): HallPanorama => ({
  id,
  x,
  y,
  heightM: 1.2,
  yawOffset,
  capturedAt: null,
  active: true,
  photos: [{ variant: 'normal', sizeBytes: 1, imageUrl: `/img/${id}` }],
  imageUrl: `/img/${id}`,
});
const tour: PanoramaTourData = {
  hall,
  panoramas: [point('a', 0.5, 0.57, 0.7), point('b', 0.5, 0.33), point('c', 0.9, 0.9)],
  links: [
    ['a', 'b'],
    ['b', 'c'],
  ],
};
const vec = (v: { x: number; y: number; z: number }) => new Vector3(v.x, v.y, v.z);

describe('写真上の向きと球の方向', () => {
  it('写真の中心は −X、右（yaw 正）は −Z、上（pitch 正）は +Y', () => {
    expect(
      vec(sphereDirection({ yaw: 0, pitch: 0 })).distanceTo(new Vector3(-1, 0, 0)),
    ).toBeCloseTo(0);
    expect(
      vec(sphereDirection({ yaw: Math.PI / 2, pitch: 0 })).distanceTo(new Vector3(0, 0, -1)),
    ).toBeCloseTo(0);
    expect(sphereDirection({ yaw: 0.3, pitch: 0.4 }).y).toBeCloseTo(Math.sin(0.4));
  });

  it('方向から向きへ戻せる', () => {
    const back = directionAngles(sphereDirection({ yaw: -2.1, pitch: -0.35 }));
    expect(back.yaw).toBeCloseTo(-2.1);
    expect(back.pitch).toBeCloseTo(-0.35);
  });

  it('入れ物を回すと、表示の向き（会場図の向き）が three の正面（−Z）に来る', () => {
    for (const [yawOffset, displayYaw] of [
      [0, 0],
      [0.7, 0],
      [-1.2, 0.9],
    ]) {
      const photoYaw = displayYaw + yawOffset;
      const front = vec(sphereDirection({ yaw: photoYaw, pitch: 0 })).applyEuler(
        new Euler(0, worldRotationY(yawOffset, displayYaw), 0),
      );
      expect(front.distanceTo(new Vector3(0, 0, -1))).toBeCloseTo(0);
    }
  });
});

describe('重ねるもの', () => {
  const pins: StagePin[] = [
    {
      id: 'p1',
      kind: 'flowers',
      label: '<b>装花</b>',
      note: null,
      x: 0.3,
      y: 0.2,
      heightM: null,
      path: null,
    },
    {
      id: 'p2',
      kind: 'route',
      label: '入場',
      note: null,
      x: 0.5,
      y: 0.95,
      heightM: null,
      path: [
        [0.5, 0.95],
        [0.5, 0.7],
      ],
    },
  ];
  const { labels, routes } = vrOverlay(tour, 'a', {
    takasago: true,
    tables: [{ id: 't1', name: '松', x: 0.38, y: 0.4, guests: ['山田 太郎'] }],
    pins,
  });
  const from = tour.panoramas[0];

  it('卓・高砂・ピンは 360度ビューと同じ式で、写真上の向き（yaw_offset を足す）に置く', () => {
    const table = labels.find((l) => l.id === 'table:t1')!;
    const expected = pointDirection(from, { x: 0.38, y: 0.4 }, hall, 0.7);
    expect(table).toMatchObject({ kind: 'table', title: '松', lines: ['山田 太郎'] });
    expect(table.yaw).toBeCloseTo(expected.yaw);
    expect(table.pitch).toBeCloseTo(expected.pitch);
    const takasago = labels.find((l) => l.kind === 'takasago')!;
    expect(takasago.yaw).toBeCloseTo(0.7);
    const pin = labels.find((l) => l.id === 'pin:p1')!;
    // 利用者の入力はそのまま文字として持つ（canvas に描く。HTML にしない）
    expect(pin).toMatchObject({ kind: 'pin', mark: '花', title: '<b>装花</b>', lines: ['装花'] });
    expect(pin.pitch).toBeCloseTo(
      pointDirection(from, { x: 0.3, y: 0.2, heightM: 0 }, hall, 0.7).pitch,
    );
  });

  it('入場ルートは床に沿った線になる', () => {
    expect(routes).toHaveLength(1);
    expect(routes[0].points.length).toBeGreaterThan(2);
    expect(routes[0].points.every((p) => p.pitch < 0)).toBe(true);
  });

  it('つながる地点にだけ矢印を出し、名前は「場所N」', () => {
    const links = labels.filter((l) => l.kind === 'link');
    expect(links.map((l) => l.title)).toEqual(['場所2']);
    expect(links[0]).toMatchObject({ targetId: 'b', pitch: VR_LINK_PITCH });
    expect(links[0].yaw).toBeCloseTo(wrapAngle(bearing(from, tour.panoramas[1], hall) + 0.7));
    expect(
      vrOverlay(tour, 'b', {})
        .labels.map((l) => l.title)
        .sort(),
    ).toEqual(['場所1', '場所3']);
  });

  it('渡さなかったものは出さない', () => {
    expect(vrOverlay(tour, 'c', {}).labels.map((l) => l.kind)).toEqual(['link']);
    expect(vrOverlay(tour, 'none', { takasago: true }).labels).toEqual([]);
  });
});

describe('矢印の当たり判定（コントローラーの select とマウスのクリックで共通）', () => {
  const { labels } = vrOverlay(tour, 'b', { takasago: true });
  const toA = labels.find((l) => l.kind === 'link' && l.targetId === 'a')!;

  it('矢印の方向を指すと、その地点を選ぶ', () => {
    expect(pickLink(labels, sphereDirection(toA))?.targetId).toBe('a');
    // 長さは問わない。少しずれていても選べる
    const near = vec(sphereDirection({ yaw: toA.yaw + 0.05, pitch: toA.pitch })).multiplyScalar(5);
    expect(pickLink(labels, near)?.targetId).toBe('a');
  });

  it('矢印から離れたところ・名札は選ばない', () => {
    expect(pickLink(labels, sphereDirection({ yaw: toA.yaw + 0.5, pitch: toA.pitch }))).toBeNull();
    const takasago = labels.find((l) => l.kind === 'takasago')!;
    expect(pickLink(labels, sphereDirection(takasago))).toBeNull();
    expect(pickLink(labels, { x: 0, y: 0, z: 0 })).toBeNull();
  });
});

describe('「VRで見る」を出す端末', () => {
  it('immersive-vr に対応した端末（Quest・Vision Pro）だけ出す', async () => {
    const asked: string[] = [];
    expect(
      await isVrSupported({
        isSessionSupported: async (mode) => {
          asked.push(mode);
          return true;
        },
      }),
    ).toBe(true);
    expect(asked).toEqual(['immersive-vr']);
  });

  it('iPhone（navigator.xr が無い）・ゴーグルの無い PC（false）・判定の失敗では出さない', async () => {
    expect(await isVrSupported(undefined)).toBe(false);
    expect(await isVrSupported(null)).toBe(false);
    expect(await isVrSupported({ isSessionSupported: async () => false })).toBe(false);
    expect(
      await isVrSupported({
        isSessionSupported: async () => {
          throw new Error('SecurityError');
        },
      }),
    ).toBe(false);
    expect(await isVrSupported({} as never)).toBe(false);
  });
});
