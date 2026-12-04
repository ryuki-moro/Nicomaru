'use client';

/**
 * 会場の360度ビュー（#414）。Photo Sphere Viewer の virtual-tour で地点を移り、
 * map プラグインでミニ会場図（現在地と向き）を出す。
 *
 * three.js を含み大きいので、SSR を避けて useEffect の中で読み込む（#411 の調査資料 6.2）。
 * 各地点は sphereCorrection で写真の向きのずれ（yaw_offset）を打ち消し、どの地点でも
 * 「向き 0 = 会場図の上（高砂側）」に揃える。地点間の矢印の向きは会場図の座標から計算する。
 */
import '@photo-sphere-viewer/core/index.css';
import '@photo-sphere-viewer/map-plugin/index.css';
import '@photo-sphere-viewer/virtual-tour-plugin/index.css';
import { useEffect, useRef, useState } from 'react';

import type { PanoramaTourData } from '@/lib/d1/panoramas';
import { bearing } from '@/lib/panorama';

/** ミニ会場図の枠の大きさ（px）。会場全体を収め、拡大・縮小の帯は globals.css で消す */
const MAP_SIZE = 128;

/** 会場の枠と高砂だけを描いたミニ会場図（SVG。map プラグインは SVG の文字列をそのまま受け取る） */
function hallMapImage({ hall }: PanoramaTourData) {
  const scale = (MAP_SIZE - 12) / Math.max(hall.widthM, hall.depthM);
  const w = Math.round(hall.widthM * scale);
  const h = Math.round(hall.depthM * scale);
  const stageW = w * 0.34;
  const stageH = Math.max(6, h * 0.05);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect x="1" y="1" width="${w - 2}" height="${h - 2}" fill="#fdf8f6" stroke="#8a6f73" stroke-width="2"/><rect x="${hall.takasagoX * w - stageW / 2}" y="${hall.takasagoY * h - stageH / 2}" width="${stageW}" height="${stageH}" rx="2" fill="#7a4655"/></svg>`;
  return { url: svg, w, h };
}

export function PanoramaTour({ tour }: { tour: PanoramaTourData }) {
  const container = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let viewer: { destroy: () => void } | null = null;
    let cancelled = false;
    (async () => {
      const [{ Viewer }, { VirtualTourPlugin }, { MapPlugin }] = await Promise.all([
        import('@photo-sphere-viewer/core'),
        import('@photo-sphere-viewer/virtual-tour-plugin'),
        import('@photo-sphere-viewer/map-plugin'),
      ]);
      if (cancelled || !container.current) return;
      const map = hallMapImage(tour);
      const names = new Map(tour.panoramas.map((p, i) => [p.id, `地点${i + 1}`]));
      const byId = new Map(tour.panoramas.map((p) => [p.id, p]));
      const nodes = tour.panoramas.map((p) => ({
        id: p.id,
        panorama: p.imageUrl,
        name: names.get(p.id),
        caption: names.get(p.id),
        // 写真上の向き = 会場図の向き + yaw_offset。PSV は「表示の向き = 写真上の向き − pan」なので pan に足す
        sphereCorrection: { pan: p.yawOffset },
        map: { x: p.x * map.w, y: p.y * map.h },
        links: tour.links
          .filter(([a, b]) => a === p.id || b === p.id)
          .map(([a, b]) => {
            const to = byId.get(a === p.id ? b : a)!;
            return { nodeId: to.id, position: { yaw: bearing(p, to, tour.hall), pitch: 0 } };
          }),
      }));
      viewer = new Viewer({
        container: container.current,
        defaultYaw: 0,
        navbar: ['zoom', 'move', 'caption', 'fullscreen'],
        lang: {
          zoom: '拡大・縮小',
          zoomOut: '縮小',
          zoomIn: '拡大',
          moveUp: '上',
          moveDown: '下',
          moveLeft: '左',
          moveRight: '右',
          fullscreen: '全画面',
          loadError: '写真を読み込めませんでした',
        },
        plugins: [
          MapPlugin.withConfig({
            static: true,
            // 会場全体を出したまま、現在地の印だけを動かす（virtual-tour の recenter: false と組）
            center: { x: map.w / 2, y: map.h / 2 },
            shape: 'square',
            size: `${MAP_SIZE}px`,
            position: 'top right',
            spotStyle: { size: 12, color: '#8a6f73', hoverColor: '#b25a6e' },
            buttons: { maximize: true, close: false, reset: false, north: false },
          }),
          VirtualTourPlugin.withConfig({
            positionMode: 'manual',
            renderMode: '3d',
            nodes,
            map: { imageUrl: map.url, size: { width: map.w, height: map.h }, recenter: false },
            transitionOptions: { showLoader: true, speed: '20rpm', effect: 'fade', rotation: true },
            // 既定は名前と説明（caption）を並べるが、どちらも「地点N」なので名前だけにする
            getLinkTooltip: (_content, link) => names.get(link.nodeId) ?? '',
          }),
        ],
      });
    })().catch((error) => {
      console.error('[PanoramaTour] ビューアを開けませんでした', error);
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
      viewer?.destroy();
    };
  }, [tour]);

  if (failed)
    return (
      <p role="alert" className="banner-error">
        360度ビューを開けませんでした。時間をおいて開き直してください。
      </p>
    );
  return (
    <div
      ref={container}
      role="application"
      aria-label="会場の360度ビュー。ドラッグで見回し、矢印で地点を移動します"
      className="venue-tour h-[70dvh] max-h-[640px] min-h-[320px] w-full overflow-hidden rounded-card bg-black"
    />
  );
}
