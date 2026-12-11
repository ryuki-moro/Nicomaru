'use client';

/**
 * 360度写真の上に演出ピンを重ねる（#417）。ピンは会場図の座標で持ち、今いる地点から見た向きを
 * src/lib/panorama.ts の pointDirection（#415 の卓と同じ計算）で計算して印を置く。
 *
 * placing が true の間は、写真の床を押した位置を会場図の座標へ戻して onPlace に渡す
 * （地点を移る矢印を押したときに誤ってピンが動かないよう、置くときだけ受け付ける）。
 * VRゴーグル（#438）でも同じピンを見られる（見るだけ。置く・選ぶはこの画面で行う）。
 *
 * focusId を渡すと、写真を開いたときにそのピンの方へ向ける（チャットの参照から開いたとき、#418）。
 */
import type { Viewer } from '@photo-sphere-viewer/core';
import type { MarkerConfig, MarkersPlugin } from '@photo-sphere-viewer/markers-plugin';
import type { VirtualTourPlugin } from '@photo-sphere-viewer/virtual-tour-plugin';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { PanoramaTour } from '@/components/venue/PanoramaTour';
import type { PanoramaTourData } from '@/lib/d1/panoramas';
import { floorPointFromPanorama, pointDirection } from '@/lib/panorama';
import { STAGE_PIN_KIND_LABEL, STAGE_PIN_MARK, type StagePin } from '@/lib/stage';

interface Props {
  tour: PanoramaTourData;
  pins: StagePin[];
  selectedId: string | null;
  /** 開いたときに一度だけ写真をこのピンへ向ける */
  focusId?: string | null;
  onSelect: (id: string) => void;
  /** 置く操作の最中だけ渡す。押した床の位置（会場図の座標） */
  onPlace?: (x: number, y: number) => void;
  /** 床でないところを押したとき */
  onMiss?: () => void;
}

/** ルートの線を床に沿わせるため、点の間をこの長さ（m）ごとに区切る */
const ROUTE_STEP_M = 0.5;

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

function pinElement(pin: StagePin, selected: boolean) {
  const el = document.createElement('span');
  el.className = `stage-pin${selected ? ' is-selected' : ''}`;
  el.textContent = STAGE_PIN_MARK[pin.kind];
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export function StagePanorama({
  tour,
  pins,
  selectedId,
  focusId = null,
  onSelect,
  onPlace,
  onMiss,
}: Props) {
  const viewerRef = useRef<Viewer | null>(null);
  const [ready, setReady] = useState(0);
  const focused = useRef(false);
  const latest = useRef({ pins, selectedId, onSelect, onPlace, onMiss });
  useEffect(() => {
    latest.current = { pins, selectedId, onSelect, onPlace, onMiss };
  });

  const render = useCallback(() => {
    const viewer = viewerRef.current;
    const markers = viewer?.getPlugin<MarkersPlugin>('markers');
    const nodeId = viewer?.getPlugin<VirtualTourPlugin>('virtual-tour')?.getCurrentNode()?.id;
    const from = tour.panoramas.find((p) => p.id === nodeId);
    if (!markers || !from) return;
    const at = (x: number, y: number, heightM = 0) =>
      pointDirection(from, { x, y, heightM }, tour.hall);
    const configs: MarkerConfig[] = [];
    for (const pin of latest.current.pins) {
      const selected = pin.id === latest.current.selectedId;
      const tooltip = {
        content: `${escapeHtml(STAGE_PIN_KIND_LABEL[pin.kind])}：${escapeHtml(pin.label)}`,
      };
      if (pin.path) {
        const line: [number, number][] = [];
        pin.path.forEach(([x, y], i) => {
          const next = pin.path![i + 1];
          if (!next) return;
          const meters = Math.hypot(
            (next[0] - x) * tour.hall.widthM,
            (next[1] - y) * tour.hall.depthM,
          );
          const steps = Math.max(1, Math.ceil(meters / ROUTE_STEP_M));
          for (let s = 0; s <= steps; s++) {
            const p = at(x + ((next[0] - x) * s) / steps, y + ((next[1] - y) * s) / steps);
            line.push([p.yaw, p.pitch]);
          }
        });
        configs.push({
          id: `${pin.id}:line`,
          polyline: line,
          svgStyle: {
            stroke: selected ? '#b25a6e' : '#7a4655',
            strokeWidth: selected ? '6px' : '4px',
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          },
          tooltip,
        });
      }
      configs.push({
        id: pin.id,
        position: at(pin.x, pin.y, pin.heightM ?? 0),
        element: pinElement(pin, selected),
        size: { width: 44, height: 44 },
        anchor: 'center center',
        tooltip,
      });
    }
    markers.setMarkers(configs);
    if (focusId && !focused.current && configs.some((c) => c.id === focusId)) {
      focused.current = true;
      void markers.gotoMarker(focusId, 0);
    }
  }, [tour, focusId]);

  const onViewer = useCallback(
    (viewer: Viewer) => {
      viewerRef.current = viewer;
      viewer.getPlugin<VirtualTourPlugin>('virtual-tour')?.addEventListener('node-changed', render);
      viewer
        .getPlugin<MarkersPlugin>('markers')
        ?.addEventListener('select-marker', ({ marker }) =>
          latest.current.onSelect(marker.id.split(':')[0]),
        );
      viewer.addEventListener('click', ({ data }) => {
        const { onPlace, onMiss } = latest.current;
        const nodeId = viewer.getPlugin<VirtualTourPlugin>('virtual-tour')?.getCurrentNode()?.id;
        const from = tour.panoramas.find((p) => p.id === nodeId);
        if (!onPlace || !from || data.rightclick) return;
        const point = floorPointFromPanorama(from, from.heightM, data, tour.hall);
        if (point) onPlace(point.x, point.y);
        else onMiss?.();
      });
      setReady((n) => n + 1);
    },
    [render, tour],
  );

  useEffect(render, [render, pins, selectedId, ready]);

  const vr = useMemo(() => ({ pins }), [pins]);

  return (
    <div className={onPlace ? 'stage-placing' : undefined}>
      <PanoramaTour tour={tour} onViewer={onViewer} vr={vr} />
    </div>
  );
}
