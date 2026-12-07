/**
 * VRゴーグルで会場の360度写真を見る（#438、調査資料 docs/調査_Phase4_VR・3D再構成.md 3章）の計算部分。
 * three.js を読み込まずに試せるよう、向き・重ねるもの・当たり判定だけをここに置く。
 *
 * VR の画面は写真をそのまま球に貼るので、重ねるものの向きは「写真上の向き」（写真の中心が 0、
 * 右回りが正。会場図の向き ＋ yaw_offset）で持つ。位置は 360度ビューと同じ pointDirection・bearing。
 * 球は SphereGeometry を scale(-1, 1, 1) して内側から見るもの（three の座標。+Y が上）。
 */
import type { PanoramaHall, PanoramaTourData } from '@/lib/d1/panoramas';
import { TABLE_TOP_M, bearing, pointDirection, wrapAngle } from '@/lib/panorama';
import { STAGE_PIN_KIND_LABEL, STAGE_PIN_MARK, type StagePin } from '@/lib/stage';

/** 写真に重ねるもの。画面ごとに今の 360度ビューと同じものを渡す */
export interface VrItems {
  /** 高砂の名札（席次の 360度ビューと同じ） */
  takasago?: boolean;
  /** 卓名と席に着くゲスト名（#415） */
  tables?: { id: string; name: string; x: number; y: number; guests: string[] }[];
  /** 演出ピン（#417） */
  pins?: StagePin[];
}

interface Direction {
  /** 写真上の向き（ラジアン） */
  yaw: number;
  pitch: number;
}

export type VrLabel = Direction & {
  id: string;
  /** 文字。利用者の入力を含むので canvas に文字として描く（HTML に入れない） */
  title: string;
  lines: string[];
  distanceM: number;
} & (
    | { kind: 'takasago' | 'table' }
    | { kind: 'pin'; mark: string }
    | { kind: 'link'; targetId: string }
  );

/** 入場ルート（#417）の線。床に沿うよう細かく区切った向きの列 */
export interface VrRoute {
  id: string;
  points: Direction[];
}

/** 地点の矢印を置く仰角。足元より少し前の床に見える高さ */
export const VR_LINK_PITCH = -0.4;
/** 矢印を選んだとみなす、向きのずれの上限（ラジアン、約7度） */
export const VR_PICK_ANGLE = 0.12;
/** ルートの線を床に沿わせるため、点の間をこの長さ（m）ごとに区切る（StagePanorama と同じ） */
const ROUTE_STEP_M = 0.5;

/** 地点の名前。360度ビューと同じく並び順で「地点N」 */
export const pointName = (tour: PanoramaTourData, id: string) =>
  `地点${tour.panoramas.findIndex((p) => p.id === id) + 1}`;

/**
 * 写真上の向きを、内側から見る球の方向（単位ベクトル）にする。
 * SphereGeometry の u（写真の左端 0・右端 1）は phi = yaw + π、θ は上から測るので
 * scale(-1, 1, 1) の後で (−cos yaw cos pitch, sin pitch, −sin yaw cos pitch)。写真の中心は −X に来る。
 */
export function sphereDirection({ yaw, pitch }: Direction): { x: number; y: number; z: number } {
  return {
    x: -Math.cos(yaw) * Math.cos(pitch),
    y: Math.sin(pitch),
    z: -Math.sin(yaw) * Math.cos(pitch),
  };
}

/** sphereDirection の逆。長さは問わない */
export function directionAngles(v: { x: number; y: number; z: number }): Direction {
  return { yaw: Math.atan2(-v.z, -v.x), pitch: Math.atan2(v.y, Math.hypot(v.x, v.z)) };
}

/**
 * 球と重ねるものをまとめた入れ物の Y 軸の回転。表示の向き（会場図の向き）displayYaw が、
 * 正面（three のカメラが初めに向く −Z）に来るようにする。地点を移っても displayYaw を変えなければ、
 * 高砂はいつも同じ方向に見える。
 */
export const worldRotationY = (yawOffset: number, displayYaw: number) =>
  wrapAngle(displayYaw + yawOffset - Math.PI / 2);

/** 地点から見た、重ねるもの（卓名・高砂・演出ピン・地点の矢印・ルートの線） */
export function vrOverlay(
  tour: PanoramaTourData,
  panoramaId: string,
  items: VrItems,
): { labels: VrLabel[]; routes: VrRoute[] } {
  const from = tour.panoramas.find((p) => p.id === panoramaId);
  if (!from) return { labels: [], routes: [] };
  const hall: PanoramaHall = tour.hall;
  const at = (to: { x: number; y: number; heightM?: number }) =>
    pointDirection(from, to, hall, from.yawOffset);
  const labels: VrLabel[] = [];
  if (items.takasago)
    labels.push({
      id: 'takasago',
      kind: 'takasago',
      title: '高砂',
      lines: [],
      ...at({ x: hall.takasagoX, y: hall.takasagoY, heightM: TABLE_TOP_M }),
    });
  for (const t of items.tables ?? [])
    labels.push({ id: `table:${t.id}`, kind: 'table', title: t.name, lines: t.guests, ...at(t) });
  const routes: VrRoute[] = [];
  for (const pin of items.pins ?? []) {
    labels.push({
      id: `pin:${pin.id}`,
      kind: 'pin',
      mark: STAGE_PIN_MARK[pin.kind],
      title: pin.label,
      lines: [STAGE_PIN_KIND_LABEL[pin.kind]],
      ...at({ x: pin.x, y: pin.y, heightM: pin.heightM ?? 0 }),
    });
    if (!pin.path) continue;
    const points: Direction[] = [];
    pin.path.forEach(([x, y], i) => {
      const next = pin.path![i + 1];
      if (!next) return;
      const meters = Math.hypot((next[0] - x) * hall.widthM, (next[1] - y) * hall.depthM);
      const steps = Math.max(1, Math.ceil(meters / ROUTE_STEP_M));
      for (let s = 0; s <= steps; s++) {
        const { yaw, pitch } = at({
          x: x + ((next[0] - x) * s) / steps,
          y: y + ((next[1] - y) * s) / steps,
          heightM: 0,
        });
        points.push({ yaw, pitch });
      }
    });
    routes.push({ id: `route:${pin.id}`, points });
  }
  for (const [a, b] of tour.links) {
    if (a !== from.id && b !== from.id) continue;
    const to = tour.panoramas.find((p) => p.id === (a === from.id ? b : a));
    if (!to) continue;
    labels.push({
      id: `link:${to.id}`,
      kind: 'link',
      targetId: to.id,
      title: pointName(tour, to.id),
      lines: [],
      yaw: wrapAngle(bearing(from, to, hall) + from.yawOffset),
      pitch: VR_LINK_PITCH,
      distanceM: Math.hypot((to.x - from.x) * hall.widthM, (to.y - from.y) * hall.depthM),
    });
  }
  return { labels, routes };
}

/**
 * 指した方向（球の入れ物の中の向き。XR コントローラーの select もマウスのクリックも同じ）に
 * いちばん近い地点の矢印。VR_PICK_ANGLE より離れていれば null。
 */
export function pickLink(
  labels: VrLabel[],
  pointing: { x: number; y: number; z: number },
  maxAngle = VR_PICK_ANGLE,
): Extract<VrLabel, { kind: 'link' }> | null {
  const length = Math.hypot(pointing.x, pointing.y, pointing.z);
  if (length === 0) return null;
  let best: { label: Extract<VrLabel, { kind: 'link' }>; angle: number } | null = null;
  for (const label of labels) {
    if (label.kind !== 'link') continue;
    const d = sphereDirection(label);
    const cos = (d.x * pointing.x + d.y * pointing.y + d.z * pointing.z) / length;
    const angle = Math.acos(Math.min(1, Math.max(-1, cos)));
    if (angle <= maxAngle && (!best || angle < best.angle)) best = { label, angle };
  }
  return best?.label ?? null;
}

/** navigator.xr のうち使うところだけ（型を three に頼らない） */
export interface XrSystemLike {
  isSessionSupported(mode: 'immersive-vr'): Promise<boolean>;
}

/**
 * 「VRで見る」を出すか。WebXR の immersive-vr に対応した端末（Quest・Vision Pro）だけ true。
 * navigator.xr の無い端末（iPhone の Safari）、ゴーグルの無い PC（false）、判定の失敗は false。
 */
export async function isVrSupported(xr: XrSystemLike | undefined | null): Promise<boolean> {
  if (!xr || typeof xr.isSessionSupported !== 'function') return false;
  try {
    return (await xr.isSessionSupported('immersive-vr')) === true;
  } catch {
    return false;
  }
}
