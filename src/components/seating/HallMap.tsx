'use client';

/**
 * 会場図。高砂・新郎側/新婦側の表示、卓の形と大きさ、卓のドラッグ移動を受け持つ。
 *
 * 卓の配置パターン（#180、SeatingLayoutEditor）と席次づくり（#181、SeatingChartEditor）で共有する。
 *   - 配置パターン: editable で卓を動かせる
 *   - 席次: editable を外して卓を押して選ぶだけにし、卓の中身（人数）と強調、ゲストのドロップを使う
 *
 * 案件に会場（#412）があれば、縦横比を実寸（幅:奥行き）にし、高砂をその会場の位置に出す。
 * 卓の位置は割合のままなので、同じ配置が会場の形に合わせて伸び縮みする。
 */
import { useRef, type ReactNode } from 'react';

import {
  HALL_SHAPE_LABEL,
  TABLE_SHAPE_LABEL,
  type HallShape,
  type HallSize,
  type TableShape,
} from '@/lib/seating/layout';

export interface HallMapTable {
  /** 画面内で卓を見分けるキー */
  key: string;
  name: string;
  capacity: number;
  shape: TableShape;
  /** 大きさの倍率（1 が標準）。省略すると標準 */
  scale?: number;
  /** 会場図の中の位置（左上 0、右下 1 の割合） */
  x: number;
  y: number;
}

/** 卓の強調。warn は定員超過や条件違反、dim は選んだゲストが座れない卓、accent は選択中のルートに付く点など補助の印 */
export type HallMapTone = 'warn' | 'dim' | 'accent';

/** ゲストを卓へドラッグするときに dataTransfer へ入れる種類 */
export const GUEST_DRAG_TYPE = 'application/x-nicomaru-guest';

const DRAG_THRESHOLD_PX = 6;
const KEY_STEP = 0.01;

interface TableBox {
  minPx: number;
  widthPct: number;
  maxPx: number;
  /** 幅 ÷ 高さ */
  ratio: number;
  aspectRatio: string;
}

/**
 * 卓の標準の大きさ。会場図の幅に合わせて伸び縮みさせる（幅の割合。最小・最大は px）。
 * 縦型の会場図は幅が狭いので、割合を大きめにする。卓ごとの倍率（scale）をこれに掛ける。
 */
const TABLE_SIZE: Record<HallShape, Record<TableShape, TableBox>> = {
  wide: {
    round: { minPx: 56, widthPct: 12, maxPx: 92, ratio: 1, aspectRatio: '1 / 1' },
    rect: { minPx: 84, widthPct: 18, maxPx: 150, ratio: 2.4, aspectRatio: '2.4 / 1' },
    rectv: { minPx: 44, widthPct: 8, maxPx: 64, ratio: 1 / 2.6, aspectRatio: '1 / 2.6' },
  },
  tall: {
    round: { minPx: 56, widthPct: 20, maxPx: 92, ratio: 1, aspectRatio: '1 / 1' },
    rect: { minPx: 84, widthPct: 32, maxPx: 150, ratio: 2.4, aspectRatio: '2.4 / 1' },
    rectv: { minPx: 44, widthPct: 14, maxPx: 64, ratio: 1 / 2.6, aspectRatio: '1 / 2.6' },
  },
};

const fmt = (n: number) => `${Math.round(n * 1000) / 1000}`;

/**
 * 卓・ピンの配置スタイル。高砂と同様に端の値（0・1 付近）でも要素の半分＋余白分だけ内側に収め、
 * 会場図の overflow-hidden で切れないようにする。
 */
export function tablePositionStyle(
  hall: HallShape,
  aspect: number,
  table: Pick<HallMapTable, 'shape' | 'scale' | 'x' | 'y'>,
  compact = false,
): { left: string; top: string; width: string; aspectRatio: string } {
  const size = TABLE_SIZE[hall][table.shape];
  const scale = table.scale || 1;
  const minW = size.minPx * scale;
  const pctW = size.widthPct * scale;
  const maxW = size.maxPx * scale;
  // 高さは幅 / tableRatio。会場図の縦横比 aspect (= 幅 / 高さ) を掛けて高さ方向の % に換算する
  const minH = minW / size.ratio;
  const pctH = (pctW * aspect) / size.ratio;
  const maxH = maxW / size.ratio;
  const pad = compact ? 2 : 4;
  const halfW = `clamp(${fmt(minW / 2)}px, ${fmt(pctW / 2)}%, ${fmt(maxW / 2)}px)`;
  const halfH = `clamp(${fmt(minH / 2)}px, ${fmt(pctH / 2)}%, ${fmt(maxH / 2)}px)`;

  return {
    left: `clamp(calc(${halfW} + ${pad}px), ${fmt(table.x * 100)}%, calc(100% - ${halfW} - ${pad}px))`,
    top: `clamp(calc(${halfH} + ${pad}px), ${fmt(table.y * 100)}%, calc(100% - ${halfH} - ${pad}px))`,
    width: `clamp(${fmt(minW)}px, ${fmt(pctW)}%, ${fmt(maxW)}px)`,
    aspectRatio: size.aspectRatio,
  };
}

interface Props<T extends HallMapTable> {
  hall: HallShape;
  /** 案件の会場の実寸。無ければ今までどおり（横型 3:2・縦型 3:4、高砂は上の中央） */
  hallSize?: HallSize | null;
  tables: T[];
  selectedKey: string | null;
  /** true なら卓を指やマウス・矢印キーで動かせる */
  editable: boolean;
  onSelect: (key: string) => void;
  onMove?: (key: string, x: number, y: number) => void;
  /** 卓の中に出す内容。省略すると「名前」と「◯名（定員）」 */
  renderBody?: (table: T) => ReactNode;
  /** 卓の読み上げ文。省略すると「名前、形、定員」 */
  describe?: (table: T) => string;
  tone?: (table: T) => HallMapTone | undefined;
  /** ゲストが卓へドロップされたとき（HTML5 drag。GUEST_DRAG_TYPE か text/plain に guestId を入れる） */
  onDropGuest?: (tableKey: string, guestId: string) => void;
  /** 小さな見本。卓は押せず、名前も出さない */
  compact?: boolean;
  /** 卓の下に重ねる絵（360度写真の地点間の線など）。会場図いっぱいに広げる */
  underlay?: ReactNode;
}

/** 会場図の縦横比（幅 / 高さ）。実寸があればそれ、無ければ横型 3:2・縦型 3:4 */
const hallAspect = (hall: HallShape, hallSize?: HallSize | null) =>
  hallSize ? hallSize.widthM / hallSize.depthM : hall === 'wide' ? 3 / 2 : 3 / 4;

/** 縦長の会場図は幅を抑え、高さが画面に収まるようにする */
const hallMaxWidth = (hall: HallShape, hallSize: HallSize | null | undefined, compact: boolean) =>
  compact
    ? 220
    : Math.round(Math.min(760, Math.max(440, 440 * hallAspect(hall, hallSize) * (4 / 3))));

/**
 * 新郎側・新婦側の表示は会場図の上に置く。図の中に重ねると、隅に置いた卓や目印と文字が重なる。
 * 小さな見本（compact）には出さない。
 */
export function HallMap<T extends HallMapTable>(props: Props<T>) {
  if (props.compact) return <HallMapBody {...props} />;
  return (
    <div className="w-full" style={{ maxWidth: hallMaxWidth(props.hall, props.hallSize, false) }}>
      <p className="mb-1 flex justify-between text-caption text-text-secondary">
        <span>◀ 新郎側</span>
        <span>新婦側 ▶</span>
      </p>
      <HallMapBody {...props} />
    </div>
  );
}

function HallMapBody<T extends HallMapTable>({
  hall,
  hallSize,
  tables,
  selectedKey,
  editable,
  onSelect,
  onMove,
  renderBody,
  describe,
  tone,
  onDropGuest,
  compact = false,
  underlay,
}: Props<T>) {
  const mapRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    key: string;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const canMove = editable && !!onMove;
  const aspect = hallAspect(hall, hallSize);
  const maxWidth = hallMaxWidth(hall, hallSize, compact);

  return (
    <div
      ref={mapRef}
      className="relative w-full overflow-hidden rounded-card border border-border-mid bg-field-filled-bg"
      style={{
        aspectRatio: hallSize
          ? `${hallSize.widthM} / ${hallSize.depthM}`
          : hall === 'wide'
            ? '3 / 2'
            : '3 / 4',
        maxWidth,
      }}
      role={compact ? 'img' : 'group'}
      aria-label={`会場図（${HALL_SHAPE_LABEL[hall]}）`}
    >
      {underlay}
      <div
        className={`pointer-events-none absolute w-[34%] -translate-x-1/2 rounded-card ${hallSize ? '-translate-y-1/2' : 'left-1/2 top-2'} bg-primary-dark px-2 text-center font-bold text-white ${
          compact ? 'py-0 text-[9px]' : 'py-1 text-caption'
        }`}
        style={
          hallSize
            ? {
                // 中心を高砂の位置に置き、端の値でも札が会場図からはみ出さないようにする
                left: `clamp(17%, ${hallSize.takasagoX * 100}%, 83%)`,
                top: `clamp(${compact ? 8 : 16}px, ${hallSize.takasagoY * 100}%, calc(100% - ${compact ? 8 : 16}px))`,
              }
            : undefined
        }
      >
        高砂
      </div>
      {tables.map((table) => {
        const on = table.key === selectedKey;
        const t = tone?.(table);
        const shapeClass = table.shape === 'round' ? 'rounded-full' : 'rounded-card';
        const position = tablePositionStyle(hall, aspect, table, compact);

        if (compact) {
          return (
            <span
              key={table.key}
              aria-hidden="true"
              className={`absolute -translate-x-1/2 -translate-y-1/2 border border-border-mid bg-surface ${shapeClass}`}
              style={position}
            />
          );
        }

        const colors = on
          ? 'z-30 border-primary bg-primary text-white shadow-sm'
          : t === 'accent'
            ? 'z-20 border-primary bg-hero-bg text-primary-darker ring-2 ring-surface shadow-sm'
            : t === 'warn'
              ? 'z-10 border-danger bg-danger-bg text-danger'
              : 'z-10 border-border-mid bg-surface text-text-primary';
        return (
          <button
            key={table.key}
            type="button"
            aria-pressed={on}
            aria-label={
              describe
                ? describe(table)
                : `${table.name}、${TABLE_SHAPE_LABEL[table.shape]}、定員${table.capacity}名${
                    canMove ? '。矢印キーで動かせます' : ''
                  }`
            }
            className={`absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center border-2 px-1 text-center leading-tight before:absolute before:left-1/2 before:top-1/2 before:content-[''] before:h-full before:min-h-11 before:w-full before:min-w-11 before:-translate-x-1/2 before:-translate-y-1/2 ${shapeClass} ${colors} ${
              t === 'dim' && !on ? 'opacity-40' : ''
            } ${canMove ? 'cursor-grab touch-none' : 'cursor-pointer'}`}
            style={position}
            onClick={() => onSelect(table.key)}
            onDragOver={
              onDropGuest
                ? (e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                  }
                : undefined
            }
            onDrop={
              onDropGuest
                ? (e) => {
                    e.preventDefault();
                    const guestId =
                      e.dataTransfer.getData(GUEST_DRAG_TYPE) ||
                      e.dataTransfer.getData('text/plain');
                    if (guestId) onDropGuest(table.key, guestId);
                  }
                : undefined
            }
            onPointerDown={(e) => {
              onSelect(table.key);
              if (!canMove) return;
              e.currentTarget.setPointerCapture?.(e.pointerId);
              drag.current = {
                key: table.key,
                startX: e.clientX,
                startY: e.clientY,
                originX: table.x,
                originY: table.y,
                moved: false,
              };
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              const rect = mapRef.current?.getBoundingClientRect();
              if (!d || d.key !== table.key || !rect || rect.width === 0) return;
              const dx = e.clientX - d.startX;
              const dy = e.clientY - d.startY;
              if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
              d.moved = true;
              onMove?.(table.key, d.originX + dx / rect.width, d.originY + dy / rect.height);
            }}
            onPointerUp={(e) => {
              e.currentTarget.releasePointerCapture?.(e.pointerId);
              drag.current = null;
            }}
            onPointerCancel={() => {
              drag.current = null;
            }}
            onKeyDown={(e) => {
              if (!canMove) return;
              const step: Record<string, [number, number]> = {
                ArrowLeft: [-KEY_STEP, 0],
                ArrowRight: [KEY_STEP, 0],
                ArrowUp: [0, -KEY_STEP],
                ArrowDown: [0, KEY_STEP],
              };
              const move = step[e.key];
              if (!move) return;
              e.preventDefault();
              onSelect(table.key);
              onMove?.(table.key, table.x + move[0], table.y + move[1]);
            }}
          >
            {renderBody ? (
              renderBody(table)
            ) : (
              <>
                <span className="line-clamp-2 max-w-full break-all text-[11px] font-bold">
                  {table.name}
                </span>
                <span className="text-[10px]">{table.capacity}名</span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}
