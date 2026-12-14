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

/** 目印どうしが重ならない最小の間隔（会場図の割合） */
export const STAGE_PIN_MIN_GAP = 0.06;

/**
 * 新しい目印を置く位置。希望の位置に既存の目印が近すぎれば、少しずつ外へずらす。
 * 図の外にはみ出さない。空きが無ければ希望の位置を返す。
 */
export function freePinSpot(pins: { x: number; y: number }[], want: StagePoint): StagePoint {
  const fit = (v: number) => Math.min(0.97, Math.max(0.03, Math.round(v * 1000) / 1000));
  const free = (x: number, y: number) =>
    pins.every((p) => Math.hypot(p.x - x, p.y - y) >= STAGE_PIN_MIN_GAP);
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
  for (let ring = 1; ring <= 8; ring += 1) {
    const r = STAGE_PIN_MIN_GAP * ring;
    for (const [dx, dy] of dirs) {
      const x = fit(start[0] + dx * r);
      const y = fit(start[1] + dy * r);
      if (free(x, y)) return [x, y];
    }
  }
  return start;
}
