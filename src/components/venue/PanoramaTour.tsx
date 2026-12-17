'use client';

/**
 * 会場の360度ビュー（#414）。Photo Sphere Viewer の virtual-tour で地点を移り、
 * map プラグインでミニ会場図（現在地と向き）を出す。
 *
 * three.js を含み大きいので、SSR を避けて useEffect の中で読み込む（#411 の調査資料 6.2）。
 * 各地点は sphereCorrection で写真の向きのずれ（yaw_offset）を打ち消し、どの地点でも
 * 「向き 0 = 会場図の上（高砂側）」に揃える。地点間の矢印の向きは会場図の座標から計算する。
 *
 * 重ねて出すもの（#415 の卓など）は markers で地点ごとに渡す。位置は表示の向き（会場図の向き）で、
 * id は SEAT_MARKER_PREFIX で始める。ほかの機能のマーカーは消さない。
 * onViewer は作ったビューアを渡す（#417 の演出ピン。印の id は SEAT_MARKER_PREFIX で始めない）。
 * onPick は写真をタップした向きを、写真上の向き（写真の中心が 0）にして返す（高砂タップでの補正用）。
 * start は初めに開く地点と表示の向き（#416「この席からの眺め」）。ビューアを作るときだけ読む。
 *
 * 照明の切り替え（#419）は、今の地点の写真だけを viewer.setPanorama で差し替える。向き・ズームは
 * 渡さないので今のまま、地点（virtual-tour のノード）も変わらないので、重ねた印も消えない。
 * 地点に着いたら同じ地点のほかの照明の写真を先読みしておき、切り替えでちらつかせない。
 *
 * vr を渡すと、VRゴーグル（WebXR の immersive-vr）に対応した端末でだけ「VRで見る」を出す（#438）。
 * 今の地点・向き・照明から始め、vr の卓名・演出ピンを重ねる。
 * 会場に splat（3D再構成）があれば「3Dで歩く（試験）」も出す（#440）。今の地点・向きから歩き始め、同じ vr を重ねる。
 */
import '@photo-sphere-viewer/core/index.css';
import '@photo-sphere-viewer/map-plugin/index.css';
import '@photo-sphere-viewer/markers-plugin/index.css';
import '@photo-sphere-viewer/virtual-tour-plugin/index.css';
import type { MarkerConfig, MarkersPlugin as Markers } from '@photo-sphere-viewer/markers-plugin';
import type { Viewer as PsvViewer } from '@photo-sphere-viewer/core';
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';

import { VrTourButton, type VrStart } from '@/components/venue/vr/VrTour';
import { WalkTourButton } from '@/components/venue/walk/WalkTour';
import type { HallPanorama, PanoramaTourData } from '@/lib/d1/panoramas';
import {
  PANORAMA_VARIANTS,
  bearing,
  pickVariant,
  wrapAngle,
  type PanoramaVariant,
} from '@/lib/panorama';
import type { VrItems } from '@/lib/vrTour';
import { isWalkEnabled } from '@/lib/walkTour';

export const SEAT_MARKER_PREFIX = 'seat-';

/** 地点を移る矢印の絵（Photo Sphere Viewer の既定と同じ形。色は文字色に従う） */
const ARROW_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" aria-hidden="true"><path fill-rule="nonzero" fill="currentColor" d="M50,50 m45,0 a45,45 0 1,0 -90,0 a45,45 0 1,0 90,0 M50,50 m38,0 a38,38 0 0,1 -76,0 a38,38 0 0,1 76,0 M50,50 m30,0 a30,30 0 1,0 -60,0 a30,30 0 1,0 60,0 M50,40 m2.5,-2.5 l17.5,17.5 a2.5,2.5 0 0 1 -5,5 l-15,-15 l-15,15 a2.5,2.5 0 0 1 -5,-5 l17.5,-17.5 a3.5,3.5 0 0 1 5,0"/></svg>';

/** ミニ会場図の枠の大きさ（px）。会場全体を収め、拡大・縮小の帯は globals.css で消す */
const MAP_SIZE = 128;
/** ビューアがこの幅（px）未満のときは、ミニ会場図が視界を塞がないよう初期折りたたみする（#451） */
export const COMPACT_MAP_WIDTH = 520;

/** MapPlugin の設定。スマホなど狭いビューアでは初期折りたたみにして視界を塞がない（#451） */
export function mapPluginConfig(map: { w: number; h: number }, viewerWidth: number) {
  return {
    static: true,
    // 会場全体を出したまま、現在地の印だけを動かす（virtual-tour の recenter: false と組）
    center: { x: map.w / 2, y: map.h / 2 },
    shape: 'square' as const,
    size: `${MAP_SIZE}px`,
    position: 'top right',
    visibleOnLoad: !(viewerWidth > 0 && viewerWidth < COMPACT_MAP_WIDTH),
    spotStyle: { size: 12, color: '#8a6f73', hoverColor: '#b25a6e' },
    buttons: { maximize: true, close: true, reset: false, north: false },
  };
}

/**
 * スマホの1本指の扱い（#535）。写真の上の縦なぞりでページが進まなくなるので、
 * 通常は1本指ではページを送り、写真は2本指で回す。全画面では画面いっぱいで送る先が無いので1本指で回す。
 */
export function touchMoveOptions(fullscreen: boolean) {
  return { touchmoveTwoFingers: !fullscreen };
}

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

const variantsOf = (p: HallPanorama) => p.photos.map((f) => f.variant);
const photoUrl = (p: HallPanorama, variant: PanoramaVariant) =>
  p.photos.find((f) => f.variant === variant)!.imageUrl;

/** URL のクエリは画面の中では変わらないので、購読はしない */
const noSubscribe = () => () => {};

export function PanoramaTour({
  tour,
  markers,
  onPick,
  onViewer,
  start,
  vr,
}: {
  tour: PanoramaTourData;
  /** 初めに開く地点と表示の向き（会場図の向き）。省くと先頭の地点で会場図の上（高砂側）を向く */
  start?: { panoramaId: string; yaw: number } | null;
  markers?: (panorama: HallPanorama) => MarkerConfig[];
  onPick?: (panorama: HallPanorama, photoYaw: number) => void;
  /**
   * 作ったビューアを受け取り、印やタップを自分で扱う画面（#417 の演出ピン）用。
   * 関数が変わるとビューアを作り直すので、useCallback で同じ関数を渡し続けること
   */
  onViewer?: (viewer: PsvViewer) => void;
  /** VRゴーグルで見るときに重ねるもの（#438）。渡したときだけ「VRで見る」を出す */
  vr?: VrItems;
}) {
  const container = useRef<HTMLDivElement>(null);
  const lightingLabelId = useId();
  const [failed, setFailed] = useState(false);
  // 「3Dで歩く（試験）」は ?experimental=1 のときだけ出す。URL はブラウザでしか読めないので、サーバーの描画では出さない
  const walkEnabled = useSyncExternalStore(
    noSubscribe,
    () => isWalkEnabled(window.location.search),
    () => false,
  );
  // ビューアを作り直さずに差し替えられるよう、最新の関数を ref に置く
  const markersRef = useRef(markers);
  const onPickRef = useRef(onPick);
  const startRef = useRef(start);
  const refreshMarkers = useRef<() => void>(() => {});
  useEffect(() => {
    onPickRef.current = onPick;
  }, [onPick]);
  useEffect(() => {
    markersRef.current = markers;
    refreshMarkers.current();
  }, [markers]);
  /** 今の地点と、見せている照明。地点に着くまでは null */
  const [shown, setShown] = useState<{ id: string; variant: PanoramaVariant } | null>(null);
  /** 照明を切り替える。ビューアを開いたら入る */
  const switchTo = useRef<(variant: PanoramaVariant) => void>(() => {});
  /** 「VRで見る」を始める地点・向き・照明。ビューアを開いたら入る */
  const vrStart = useRef<() => VrStart | null>(() => null);
  const tourVariants = PANORAMA_VARIANTS.filter((v) =>
    tour.panoramas.some((p) => variantsOf(p).includes(v.id)),
  );
  const here = tour.panoramas.find((p) => p.id === shown?.id);
  const available = new Set(here ? variantsOf(here) : []);

  useEffect(() => {
    let viewer: PsvViewer | null = null;
    let cancelled = false;
    // 選んでいる照明。地点を移っても、その地点にあればこの照明で見せる
    let wanted: PanoramaVariant = 'normal';
    // 各地点のノードに入れてある写真の照明。今の地点で切り替えた照明はノードに入れないので、
    // 今の地点では見えている照明と違うことがある（ほかへ移ったときに syncNodes で合わせる）
    const nodeVariant = new Map<string, PanoramaVariant>();
    (async () => {
      const [{ Viewer: ViewerClass }, { VirtualTourPlugin }, { MapPlugin }, { MarkersPlugin }] =
        await Promise.all([
          import('@photo-sphere-viewer/core'),
          import('@photo-sphere-viewer/virtual-tour-plugin'),
          import('@photo-sphere-viewer/map-plugin'),
          import('@photo-sphere-viewer/markers-plugin'),
        ]);
      if (cancelled || !container.current) return;
      const map = hallMapImage(tour);
      const names = new Map(tour.panoramas.map((p, i) => [p.id, `場所${i + 1}`]));
      const byId = new Map(tour.panoramas.map((p) => [p.id, p]));
      const nodes = tour.panoramas.map((p) => {
        nodeVariant.set(p.id, pickVariant(variantsOf(p), wanted));
        return {
          id: p.id,
          panorama: photoUrl(p, nodeVariant.get(p.id)!),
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
        };
      });
      const psv = new ViewerClass({
        container: container.current,
        defaultYaw: startRef.current?.yaw ?? 0,
        navbar: ['zoom', 'move', 'caption', 'fullscreen'],
        ...touchMoveOptions(false),
        lang: {
          twoFingers: '2本指で写真を回せます（全画面なら1本指で回せます）',
          zoom: '拡大・縮小',
          zoomOut: '縮小',
          zoomIn: '拡大',
          moveUp: '上',
          moveDown: '下',
          moveLeft: '左',
          moveRight: '右',
          fullscreen: '全画面',
          description: '説明',
          map: '会場図',
          close: '閉じる',
          mapMaximize: '会場図を拡大',
          mapMinimize: '会場図を元に戻す',
          loadError: '写真を読み込めませんでした',
        },
        plugins: [
          MarkersPlugin,
          MapPlugin.withConfig(mapPluginConfig(map, container.current.clientWidth)),
          VirtualTourPlugin.withConfig({
            positionMode: 'manual',
            renderMode: '3d',
            nodes,
            startNodeId: startRef.current?.panoramaId,
            map: { imageUrl: map.url, size: { width: map.w, height: map.h }, recenter: false },
            transitionOptions: { showLoader: true, speed: '20rpm', effect: 'fade', rotation: true },
            // 既定は名前と説明（caption）を並べるが、どちらも「地点N」なので名前だけにする
            getLinkTooltip: (_content, link) => names.get(link.nodeId) ?? '',
            // 既定の矢印は絵だけのボタンで、読み上げでは名前が無い。行き先の名前をつける
            arrowStyle: {
              element: (link) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'psv-virtual-tour-arrow';
                button.innerHTML = ARROW_SVG;
                button.setAttribute('aria-label', `${names.get(link.nodeId) ?? '次の地点'}へ移動`);
                return button;
              },
            },
          }),
        ],
      });
      viewer = psv;
      psv.addEventListener('fullscreen', ({ fullscreenEnabled }) =>
        psv.setOptions(touchMoveOptions(fullscreenEnabled)),
      );
      const tourPlugin = psv.getPlugin<InstanceType<typeof VirtualTourPlugin>>(VirtualTourPlugin);
      const markerPlugin = psv.getPlugin<Markers>(MarkersPlugin);
      const current = () => byId.get(tourPlugin.getCurrentNode()?.id ?? '');
      refreshMarkers.current = () => {
        const panorama = current();
        if (!panorama) return;
        markerPlugin.removeMarkers(
          markerPlugin
            .getMarkers()
            .map((m) => m.id)
            .filter((id) => id.startsWith(SEAT_MARKER_PREFIX)),
          false,
        );
        for (const marker of markersRef.current?.(panorama) ?? [])
          markerPlugin.addMarker(marker, false);
        markerPlugin.renderMarkers();
      };
      tourPlugin.addEventListener('node-changed', () => refreshMarkers.current());
      // 写真上の向き = 表示の向き + yaw_offset（sphereCorrection の pan）
      psv.addEventListener('click', ({ data }) => {
        const panorama = current();
        if (panorama && !data.rightclick && !data.marker)
          onPickRef.current?.(panorama, wrapAngle(data.yaw + panorama.yawOffset));
      });
      // ノードの写真を選んでいる照明に合わせる。今の地点のノードを変えると読み直しになるので、
      // 今の地点はほかへ移ったときに合わせる
      const syncNodes = () => {
        const current = tourPlugin.getCurrentNode()?.id;
        for (const p of tour.panoramas) {
          const variant = pickVariant(variantsOf(p), wanted);
          if (p.id === current || nodeVariant.get(p.id) === variant) continue;
          nodeVariant.set(p.id, variant);
          tourPlugin.updateNode({ id: p.id, panorama: photoUrl(p, variant) });
        }
      };
      tourPlugin.addEventListener('node-changed', ({ node }) => {
        const p = byId.get(node.id)!;
        setShown({ id: p.id, variant: nodeVariant.get(p.id)! });
        syncNodes();
        for (const variant of variantsOf(p))
          if (variant !== nodeVariant.get(p.id))
            viewer?.textureLoader.preloadPanorama(photoUrl(p, variant)).catch(() => {});
      });
      switchTo.current = (variant) => {
        const id = tourPlugin.getCurrentNode()?.id;
        const p = id ? byId.get(id) : undefined;
        // 地点の移動や前の切り替えの読み込み中は受けない（setPanorama がそちらを止めてしまう）
        if (
          !viewer ||
          viewer.state.loadingPromise !== null ||
          !p ||
          !variantsOf(p).includes(variant)
        )
          return;
        wanted = variant;
        setShown({ id: p.id, variant });
        syncNodes();
        viewer
          .setPanorama(photoUrl(p, variant), {
            showLoader: false,
            transition: { effect: 'fade', rotation: false, speed: 500 },
          })
          .catch(() => {});
      };
      vrStart.current = () => {
        const id = tourPlugin.getCurrentNode()?.id;
        return id ? { panoramaId: id, yaw: psv.getPosition().yaw, variant: wanted } : null;
      };
      onViewer?.(psv);
    })().catch((error) => {
      console.error('[PanoramaTour] ビューアを開けませんでした', error);
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
      refreshMarkers.current = () => {};
      switchTo.current = () => {};
      vrStart.current = () => null;
      viewer?.destroy();
    };
  }, [tour, onViewer]);

  if (failed)
    return (
      <p role="alert" className="banner-error">
        360度ビューを開けませんでした。時間をおいて開き直してください。
      </p>
    );
  return (
    <div className="space-y-2">
      <div
        ref={container}
        role="application"
        aria-label="会場の360度ビュー。ドラッグで見回し、矢印で場所を移動します"
        className="venue-tour h-[70dvh] max-h-[640px] min-h-[320px] w-full overflow-hidden rounded-card bg-black"
      />
      <p className="hidden text-label text-text-muted pointer-coarse:block">
        2本指で写真を回せます。1本指でなぞると画面が動きます。全画面にすると1本指で回せます。
      </p>
      {vr && (
        <div className="flex flex-wrap gap-2 empty:hidden">
          <VrTourButton tour={tour} items={vr} start={() => vrStart.current()} />
          {walkEnabled && (
            <WalkTourButton
              hall={tour.hall}
              items={vr}
              from={() => {
                const at = vrStart.current();
                const p = at && tour.panoramas.find((q) => q.id === at.panoramaId);
                return p ? { x: p.x, y: p.y, heading: at.yaw } : null;
              }}
            />
          )}
        </div>
      )}
      {tourVariants.length > 1 && (
        <div
          role="group"
          aria-labelledby={lightingLabelId}
          className="flex flex-wrap items-center gap-2"
        >
          <span id={lightingLabelId} className="text-label font-medium text-text-secondary">
            照明
          </span>
          {tourVariants.map((v) => (
            <button
              key={v.id}
              type="button"
              className={`min-h-[44px] rounded-full border px-4 text-body disabled:opacity-40 ${
                shown?.variant === v.id
                  ? 'border-primary bg-primary font-bold text-white'
                  : 'border-border-mid text-text-secondary'
              }`}
              aria-pressed={shown?.variant === v.id}
              disabled={!available.has(v.id)}
              onClick={() => switchTo.current(v.id)}
            >
              {v.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
