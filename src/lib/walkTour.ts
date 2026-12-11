/**
 * 会場を3Dで歩く試験表示（#440、調査資料 docs/調査_Phase4_VR・3D再構成.md 5章）の計算部分。
 * three.js・Spark を読み込まずに試せるよう、座標の変換・歩く・重ねるもの・fps の数え方だけをここに置く。
 *
 * 座標（demo/venue-360/README.md「会場図座標へ直す式」）: 会場図の (x, y)（左上 0・右下 1、上が高砂）と
 * 床からの高さ h は、three の (X, Y, Z) = (x × width_m, h, y × depth_m)。会場図の上（高砂）は −Z。
 * 向き yaw は three のカメラの rotation.y（0 で −Z、つまり高砂を向く。正は左回り）。
 * 会場図の方位 heading（上 = 0、時計回り）とは yaw = −heading の関係。
 */
import type { PanoramaHall } from '@/lib/d1/panoramas';
import { TABLE_TOP_M } from '@/lib/panorama';
import { STAGE_PIN_KIND_LABEL, STAGE_PIN_MARK } from '@/lib/stage';
import type { VrItems } from '@/lib/vrTour';

type Hall = Pick<PanoramaHall, 'widthM' | 'depthM'>;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** 目の高さ（m）。客席に座った人の目の高さ（360度写真の客席の地点と同じ） */
export const WALK_EYE_M = 1.2;
/** 壁からこれより近くへは寄らない（m）。会場の外へ出ないように */
export const WALK_WALL_MARGIN_M = 0.4;
/** 歩く速さ（m/秒） */
export const WALK_SPEED_MPS = 1.4;
/** 描画の DPR の上限。#439 の計測でスマホ相当は DPR 3 で約 20fps、2 で約 37fps だったため 2 */
export const WALK_MAX_DPR = 2;
/** 名札がカメラ前方からこれより近いときは、この奥行きで見た大きさに抑える（m） */
export const WALK_LABEL_NEAR_M = 5;
/** 1つの名札が画面の幅・高さに占める割合の上限。視界端や近距離で見切れないようにする */
export const WALK_LABEL_MAX_VIEW_WIDTH = 0.28;
export const WALK_LABEL_MAX_VIEW_HEIGHT = 0.22;
/** 横長の画面での縦の画角（度） */
export const WALK_FOV_DEG = 70;
/** 縦長の画面でも横にこれだけは見えるようにする（度）。スマホの縦持ちで視野が狭くなりすぎないように */
export const WALK_MIN_HFOV_DEG = 75;
/** 縦の画角の上限（度）。これを超えると端の歪みが強くなる */
export const WALK_MAX_FOV_DEG = 100;
/** 名札の下端を置く高さ（卓の天板からの浮き、m）。天板の上の花などに埋もれないように */
const LABEL_LIFT_M = 0.35;
/** ルートの線を床から浮かせる高さ（m） */
const ROUTE_LIFT_M = 0.03;

/** 会場図の座標（割合）と床からの高さを、three の座標にする */
export const hallToWorld = (p: { x: number; y: number }, hall: Hall, heightM: number): Vec3 => ({
  x: p.x * hall.widthM,
  y: heightM,
  z: p.y * hall.depthM,
});

/** hallToWorld の逆。高さは捨てる */
export const worldToHall = (p: { x: number; z: number }, hall: Hall) => ({
  x: p.x / hall.widthM,
  y: p.z / hall.depthM,
});

/** 会場の中（壁から WALK_WALL_MARGIN_M 内側）に収める。会場が狭すぎるときは中央 */
export function clampToHall(p: Vec3, hall: Hall): Vec3 {
  const clamp = (v: number, size: number) => {
    const m = Math.min(WALK_WALL_MARGIN_M, size / 2);
    return Math.min(size - m, Math.max(m, v));
  };
  return { x: clamp(p.x, hall.widthM), y: p.y, z: clamp(p.z, hall.depthM) };
}

/** 会場図の方位（上 = 0、時計回り）を three のカメラの yaw にする */
export const headingToYaw = (heading: number) => -heading;

/**
 * 歩く。forward は前（+1）・後ろ（−1）、right は右（+1）・左（−1）。どちらも −1〜1。
 * 斜めでも速さは変えない。結果は会場の中に収める。
 */
export function walkStep(
  position: Vec3,
  yaw: number,
  input: { forward: number; right: number },
  seconds: number,
  hall: Hall,
  speed = WALK_SPEED_MPS,
): Vec3 {
  const length = Math.hypot(input.forward, input.right);
  if (length === 0 || seconds <= 0) return clampToHall(position, hall);
  const k = (speed * seconds) / Math.max(1, length);
  // 前は (−sin yaw, 0, −cos yaw)、右は (cos yaw, 0, −sin yaw)
  const dx = -Math.sin(yaw) * input.forward + Math.cos(yaw) * input.right;
  const dz = -Math.cos(yaw) * input.forward - Math.sin(yaw) * input.right;
  return clampToHall({ x: position.x + dx * k, y: position.y, z: position.z + dz * k }, hall);
}

/**
 * 歩き始める位置と向き。360度ビューの今の地点（会場図の座標）と表示の向き（会場図の方位）から。
 * 地点が無ければ会場の中央の後ろ寄りから高砂を向く。
 */
export function walkStart(
  hall: Hall,
  from?: { x: number; y: number; heading: number } | null,
): { position: Vec3; yaw: number } {
  const at = from ?? { x: 0.5, y: 0.8, heading: 0 };
  return {
    position: clampToHall(hallToWorld(at, hall, WALK_EYE_M), hall),
    yaw: headingToYaw(at.heading),
  };
}

/** 3Dの中に置く名札。文字は利用者の入力を含むので canvas に文字として描く（HTML に入れない） */
export type WalkLabel = {
  id: string;
  title: string;
  lines: string[];
  /** 名札を置く点（three の座標）。卓・高砂は名札の下端、ピンは印の中心をここに合わせる */
  position: Vec3;
} & ({ kind: 'takasago' | 'table' } | { kind: 'pin'; mark: string });

export interface WalkRoute {
  id: string;
  /** 床の上の折れ線（three の座標） */
  points: Vec3[];
}

/** 重ねるもの（卓名・高砂・演出ピン・入場ルート）を three の座標に置く。中身は VR（#438）と同じ */
export function walkOverlay(
  hall: PanoramaHall,
  items: VrItems,
): { labels: WalkLabel[]; routes: WalkRoute[] } {
  const labels: WalkLabel[] = [];
  const routes: WalkRoute[] = [];
  if (items.takasago)
    labels.push({
      id: 'takasago',
      kind: 'takasago',
      title: '高砂',
      lines: [],
      position: hallToWorld(
        { x: hall.takasagoX, y: hall.takasagoY },
        hall,
        TABLE_TOP_M + LABEL_LIFT_M,
      ),
    });
  for (const t of items.tables ?? [])
    labels.push({
      id: `table:${t.id}`,
      kind: 'table',
      title: t.name,
      lines: t.guests,
      position: hallToWorld(t, hall, TABLE_TOP_M + LABEL_LIFT_M),
    });
  for (const pin of items.pins ?? []) {
    labels.push({
      id: `pin:${pin.id}`,
      kind: 'pin',
      mark: STAGE_PIN_MARK[pin.kind],
      title: pin.label,
      lines: [STAGE_PIN_KIND_LABEL[pin.kind]],
      // 床のピン（高さ未設定）は印が床に埋もれないよう少し浮かせる
      position: hallToWorld(pin, hall, Math.max(pin.heightM ?? 0, 0.3)),
    });
    if (pin.path && pin.path.length >= 2)
      routes.push({
        id: `route:${pin.id}`,
        points: pin.path.map(([x, y]) => hallToWorld({ x, y }, hall, ROUTE_LIFT_M)),
      });
  }
  return { labels, routes };
}

/**
 * 3D 空間の名札（Sprite）に掛ける倍率（0〜1）を返す。
 * 透視投影の拡大はユークリッド距離ではなくカメラ前方の奥行き（depthM）に反比例するため、
 * depthM を基準に近距離を頭打ちにし、さらに画面幅・高さに対する上限で抑える。
 */
export function walkLabelScale(
  baseSize: { width: number; height: number },
  depthM: number,
  viewport: { fovDeg: number; aspect: number },
): number {
  if (depthM <= 0 || baseSize.width <= 0 || baseSize.height <= 0 || viewport.aspect <= 0) return 0;
  const near = Math.min(1, depthM / WALK_LABEL_NEAR_M);
  const viewH = 2 * depthM * Math.tan(((viewport.fovDeg / 2) * Math.PI) / 180);
  const viewW = viewH * viewport.aspect;
  const maxByWidth = (viewW * WALK_LABEL_MAX_VIEW_WIDTH) / baseSize.width;
  const maxByHeight = (viewH * WALK_LABEL_MAX_VIEW_HEIGHT) / baseSize.height;
  return Math.min(near, maxByWidth, maxByHeight);
}

/**
 * 画面の縦横比（幅÷高さ）からカメラの縦の画角（度）を決める。横長では WALK_FOV_DEG のまま。
 * 縦長では横の画角が WALK_MIN_HFOV_DEG を下回らないよう縦の画角を広げ、WALK_MAX_FOV_DEG で止める。
 */
export function walkFovDeg(aspect: number): number {
  if (!(aspect > 0)) return WALK_FOV_DEG;
  const halfH = (WALK_MIN_HFOV_DEG / 2) * (Math.PI / 180);
  const needed = 2 * Math.atan(Math.tan(halfH) / aspect) * (180 / Math.PI);
  return Math.min(WALK_MAX_FOV_DEG, Math.max(WALK_FOV_DEG, needed));
}

/**
 * 「3Dで歩く（試験）」の入口を出すか。URL クエリに ?experimental=1 があるときだけ出す。
 * 成約後の打合せで使う根拠が見つからず、実機のスマホで 20fps を確かめていない（#439 の見送り条件が未確認）ため、
 * 普段の画面には出さず、発表・検証のときだけ開けるようにする。
 */
export const isWalkEnabled = (search: string): boolean =>
  new URLSearchParams(search).get('experimental') === '1';

/** URL クエリにデバッグ用パラメータ（?debug=1）があるときだけ、確認用の fps 表示を有効にする */
export const isWalkDebug = (search: string): boolean =>
  new URLSearchParams(search).get('debug') === '1';

/**
 * fps を数える（確認用の表示）。tick に毎フレームの時刻（ミリ秒）を渡すと、windowMs ごとに
 * その間の平均 fps を返す（途中は null）。
 */
export function createFpsMeter(windowMs = 1000) {
  let start: number | null = null;
  let frames = 0;
  return (now: number): number | null => {
    if (start === null) {
      start = now;
      frames = 0;
      return null;
    }
    frames += 1;
    const elapsed = now - start;
    if (elapsed < windowMs) return null;
    const fps = (frames * 1000) / elapsed;
    start = now;
    frames = 0;
    return fps;
  };
}
