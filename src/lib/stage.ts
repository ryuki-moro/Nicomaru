/**
 * 演出ピン（#417）の共通部分。サーバーとブラウザーの両方で使う。
 *
 * ピンは会場図の座標（左上 0・右下 1、高砂が上）で持ち、2D会場図にも360度写真にも同じ位置に出す。
 * 入場ルートだけは点列（path）を持ち、始点を x, y にそろえる。
 */
export const STAGE_PIN_KINDS = [
  'route',
  'position',
  'flowers',
  'screen',
  'spotlight',
  'cake_photo',
  'bgm',
  'memo',
] as const;
export type StagePinKind = (typeof STAGE_PIN_KINDS)[number];

export const STAGE_PIN_KIND_LABEL: Record<StagePinKind, string> = {
  route: '入場ルート',
  position: '立ち位置',
  flowers: '装花',
  screen: 'スクリーン・映像',
  spotlight: 'スポット照明',
  cake_photo: 'ケーキ・フォト',
  bgm: 'BGM切替',
  memo: 'メモ',
};

/** ピンの中に出す1文字（色だけに頼らず種類を見分ける） */
export const STAGE_PIN_MARK: Record<StagePinKind, string> = {
  route: '入',
  position: '立',
  flowers: '花',
  screen: '映',
  spotlight: '照',
  cake_photo: '写',
  bgm: '音',
  memo: '記',
};

/** 高さを持つ種類と、追加したときの高さ（m、床から） */
export const STAGE_PIN_DEFAULT_HEIGHT: Partial<Record<StagePinKind, number>> = {
  screen: 2.5,
  spotlight: 4,
};
export const STAGE_PIN_HEIGHT_MAX = 10;
export const STAGE_PINS_MAX = 50;
export const STAGE_ROUTE_POINTS_MAX = 20;
export const STAGE_LABEL_MAX = 30;
export const STAGE_NOTE_MAX = 500;

export type StagePoint = [number, number];

export interface StagePin {
  id: string;
  kind: StagePinKind;
  label: string;
  note: string | null;
  x: number;
  y: number;
  heightM: number | null;
  /** 入場ルートの点列（始点を含む）。ルート以外は null */
  path: StagePoint[] | null;
}

export const STAGE_PLAN_STATUSES = ['draft', 'submitted', 'approved', 'returned'] as const;
export type StagePlanStatus = (typeof STAGE_PLAN_STATUSES)[number];

export interface StagePlan {
  status: StagePlanStatus;
  version: number;
  feedback: string | null;
  submittedAt: string | null;
  pins: StagePin[];
}

/** 目印（直径25px）どうしが重ならない、中心どうしの最小の間隔（px） */
export const STAGE_PIN_MIN_GAP_PX = 30;
/** 会場図の幅の最小値（px）。スマホ（390px）の画面でも重ならないよう、この幅で間隔を測る */
export const STAGE_MAP_MIN_WIDTH_PX = 340;

/**
 * 新しい目印を置く位置。希望の位置に既存の目印が近すぎれば、少しずつ外へずらす。
 * 間隔は会場図の実寸（縦横比 aspect = 幅 / 高さ）から px で測る。図の外にはみ出さない。
 * 空きが無ければ希望の位置を返す。
 */
export function freePinSpot(
  pins: { x: number; y: number }[],
  want: StagePoint,
  aspect = 1.5,
): StagePoint {
  const fit = (v: number) => Math.min(0.97, Math.max(0.03, Math.round(v * 1000) / 1000));
  const width = STAGE_MAP_MIN_WIDTH_PX;
  const height = width / aspect;
  const free = (x: number, y: number) =>
    pins.every((p) => Math.hypot((p.x - x) * width, (p.y - y) * height) >= STAGE_PIN_MIN_GAP_PX);
  const start: StagePoint = [fit(want[0]), fit(want[1])];
  if (free(start[0], start[1])) return start;
  const dirs = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
    [1, 1],
    [-1, 1],
    [-1, -1],
    [1, -1],
  ];
  for (let ring = 1; ring <= 12; ring += 1) {
    const r = STAGE_PIN_MIN_GAP_PX * ring;
    for (const [dx, dy] of dirs) {
      const x = fit(start[0] + (dx * r) / width);
      const y = fit(start[1] + (dy * r) / height);
      if (free(x, y)) return [x, y];
    }
  }
  // 8方向の探索で空きが見つからなければ、図の全体を格子状に探す
  const step = STAGE_PIN_MIN_GAP_PX / 2;
  for (let y = 0.03 * height; y <= 0.97 * height; y += step)
    for (let x = 0.03 * width; x <= 0.97 * width; x += step)
      if (free(fit(x / width), fit(y / height))) return [fit(x / width), fit(y / height)];
  return start;
}
