'use client';

/**
 * 会場の360度写真に、配置パターンの卓名と席に着くゲスト名を重ねる（#415）。
 * 位置は会場図の座標から計算する（src/lib/panorama.ts の pointDirection）。
 * ビューアは写真の向きのずれを打ち消して「表示の向き = 会場図の向き」にしているので、yawOffset は渡さない。
 * initialTableId があれば、その卓にいちばん近い地点から高砂を向いて開く（#416、seatViewStart）。
 * VRゴーグル（#438）でも同じ高砂・卓名・ゲスト名を重ねる。
 */
import type { MarkerConfig } from '@photo-sphere-viewer/markers-plugin';
import { useCallback, useMemo, useState } from 'react';

import { PanoramaTour, SEAT_MARKER_PREFIX } from '@/components/venue/PanoramaTour';
import type { HallPanorama, PanoramaTourData, SeatingOverlay } from '@/lib/d1/panoramas';
import { pointDirection, seatViewStart } from '@/lib/panorama';

/** 名札の要素。ゲスト名は利用者の入力なので textContent で入れる */
function label(title: string, lines: string[], extraClass = '') {
  const el = document.createElement('div');
  el.className = `seat-marker ${extraClass}`;
  const strong = document.createElement('strong');
  strong.textContent = title;
  el.append(
    strong,
    ...lines.map((line) => Object.assign(document.createElement('div'), { textContent: line })),
  );
  return el;
}

export function SeatingTour({
  tour,
  overlays,
  chartLayoutId,
  initialLayoutId,
  initialTableId = null,
}: {
  tour: PanoramaTourData;
  overlays: SeatingOverlay[];
  /** 席次で選ばれている配置パターン */
  chartLayoutId: string | null;
  initialLayoutId: string | null;
  /** 「この席からの眺め」（#416）。初めの配置パターンのこの卓に近い地点から、高砂を向いて開く */
  initialTableId?: string | null;
}) {
  const [layoutId, setLayoutId] = useState(
    overlays.some((o) => o.id === initialLayoutId) ? initialLayoutId : (overlays[0]?.id ?? null),
  );
  const overlay = overlays.find((o) => o.id === layoutId) ?? null;
  const { hall } = tour;
  // 開いたときの卓だけを見る（配置パターンを選び直しても、開いた地点の説明は変えない）
  const [seatView] = useState(() => {
    const table = overlay?.tables.find((t) => t.id === initialTableId);
    const start = table ? seatViewStart(table, tour.panoramas, hall) : null;
    return table && start
      ? {
          table,
          ...start,
          pointName: `場所${tour.panoramas.indexOf(start.panorama) + 1}`,
        }
      : null;
  });

  const markers = useCallback(
    (panorama: HallPanorama): MarkerConfig[] => {
      const place = (to: { x: number; y: number }) => {
        const { yaw, pitch } = pointDirection(panorama, to, hall);
        return { yaw, pitch };
      };
      return [
        {
          id: `${SEAT_MARKER_PREFIX}takasago`,
          element: label('高砂', [], 'seat-marker--takasago'),
          position: place({ x: hall.takasagoX, y: hall.takasagoY }),
          anchor: 'bottom center',
        },
        ...(overlay?.tables ?? []).map((t) => ({
          id: `${SEAT_MARKER_PREFIX}${t.id}`,
          element: label(t.name, t.guests),
          position: place(t),
          anchor: 'bottom center',
        })),
      ];
    },
    [hall, overlay],
  );

  const vr = useMemo(() => ({ takasago: true, tables: overlay?.tables ?? [] }), [overlay]);

  return (
    <div className="flex flex-col gap-3">
      {overlays.length > 1 && (
        <div>
          <label htmlFor="seating-tour-layout" className="field-label">
            配置パターン
          </label>
          <select
            id="seating-tour-layout"
            className="field"
            value={layoutId ?? ''}
            onChange={(e) => setLayoutId(e.target.value)}
          >
            {overlays.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
                {o.id === chartLayoutId ? '（席次で使用中）' : ''}
              </option>
            ))}
          </select>
        </div>
      )}
      {seatView && (
        <p role="status" className="flex flex-wrap items-center gap-2 text-label">
          <strong>「{seatView.table.name}」からの眺め</strong>
          <span className="text-text-secondary">
            {seatView.pointName}（卓から約{seatView.distanceM.toFixed(1)}m）で高砂を向いています
          </span>
          {seatView.approximate && (
            <span className="badge badge-warning">目安（近くで撮った写真がありません）</span>
          )}
        </p>
      )}
      <PanoramaTour
        tour={tour}
        markers={markers}
        vr={vr}
        start={seatView && { panoramaId: seatView.panorama.id, yaw: seatView.yaw }}
      />
    </div>
  );
}
