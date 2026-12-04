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
