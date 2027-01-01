'use client';

/**
 * 会場の3Dを会場図に合わせる（#965）。真上から見た3Dと会場図で同じ場所を2〜3点タップしてもらい、
 * 向き・縮尺・位置を求める。2点そろうと、合わせた3Dを会場図の下に重ねて見せる。
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import type { SplatExtent, SplatTopView } from '@/components/venue/walk/splatTopView';
import type { PanoramaHall } from '@/lib/d1/panoramas';
import { type SplatAlignment, solveSplatAlignment } from '@/lib/splatAlign';

const MAX_POINTS = 3;
const KEY_STEP = 0.005;

/** 画像の中の位置（左上 0・右下 1） */
interface Spot {
  x: number;
  y: number;
}

/** 3Dを読み込んだ結果。真上から見た画像と、その画像が写す範囲 */
interface Seen {
  image: string;
  flip: boolean;
  extent: SplatExtent;
}

export function SplatAligner({
  hall,
  splat,
  busy,
  onSave,
}: {
  hall: PanoramaHall;
  splat: NonNullable<PanoramaHall['splat']>;
  busy: boolean;
  onSave: (alignment: SplatAlignment) => void;
}) {
  const [view, setView] = useState<SplatTopView | null>(null);
  const [failed, setFailed] = useState(false);
  const [flip, setFlip] = useState(splat.alignment?.flip ?? false);
  const [seen, setSeen] = useState<Seen | null>(null);
  const [overlay, setOverlay] = useState<string | null>(null);
  const [splatSpots, setSplatSpots] = useState<Spot[]>([]);
  const [hallSpots, setHallSpots] = useState<Spot[]>([]);

  useEffect(() => {
    let alive = true;
    let made: SplatTopView | null = null;
    (async () => {
      const { createSplatTopView } = await import('@/components/venue/walk/splatTopView');
      const created = await createSplatTopView(splat.url);
      if (!alive) return created.dispose();
      made = created;
      setView(created);
    })().catch((error) => {
      console.error('[SplatAligner] 3Dデータを読み込めませんでした', error);
      if (alive) setFailed(true);
    });
    return () => {
      alive = false;
      made?.dispose();
    };
  }, [splat.url]);

  // 元の向きのまま真上から見た3D
  useEffect(() => {
    if (!view) return;
    let alive = true;
    const extent = view.extent(flip);
    void view
      .render({ flip, yaw: 0, scale: 1, x: 0, y: 0, z: 0 }, extent, extent.rect, () => alive)
      .then((image) => {
        if (!alive || !image) return;
        // 反転すると場所が変わるので、前の画像に置いた点は消す
        setSplatSpots([]);
        setHallSpots([]);
        setSeen({ image, flip, extent });
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [view, flip]);

  const count = Math.min(splatSpots.length, hallSpots.length);
  const solved = useMemo(() => {
    if (!seen) return null;
    const { rect, floor } = seen.extent;
    return solveSplatAlignment(
      splatSpots.map((p) => ({ x: rect.x + p.x * rect.width, z: rect.z + p.y * rect.depth })),
      hallSpots.map((p) => ({ x: p.x * hall.widthM, z: p.y * hall.depthM })),
      floor,
      seen.flip,
    );
  }, [seen, splatSpots, hallSpots, hall.widthM, hall.depthM]);

  // 合わせた3Dを会場図の範囲で描く
  useEffect(() => {
    if (!view || !seen || !solved) return;
    let alive = true;
    void view
      .render(
        solved.alignment,
        seen.extent,
        { x: 0, z: 0, width: hall.widthM, depth: hall.depthM },
        () => alive,
      )
      .then((image) => alive && setOverlay(image))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [view, seen, solved, hall.widthM, hall.depthM]);

  if (failed)
    return (
      <p role="alert" className="banner-error">
        3Dを読み込めませんでした。時間をおいて開き直してください。
      </p>
    );
  if (!seen)
    return (
      <p role="status" className="text-body">
        3Dを読み込んでいます…
      </p>
    );
  return (
    <div className="space-y-3">
      <p className="text-body">
        3Dと会場図の同じ場所を、同じ順番で2〜3か所タップしてください。部屋の角のように離れた場所を選ぶと正確に合います。
      </p>
      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <SpotPicker
          name="3D"
          title="真上から見た3D"
          aspect={seen.extent.rect.width / seen.extent.rect.depth}
          image={{ src: seen.image, alt: '' }}
          spots={splatSpots}
          onChange={setSplatSpots}
        />
        <SpotPicker
          name="会場図"
          title="会場図"
          aspect={hall.widthM / hall.depthM}
          image={solved && overlay ? { src: overlay, alt: '会場図に合わせた3D' } : null}
          spots={hallSpots}
          onChange={setHallSpots}
        >
          <span
            className="absolute -translate-x-1/2 -translate-y-1/2 rounded-card bg-primary-dark px-4 text-caption font-bold text-white"
            style={{ left: `${hall.takasagoX * 100}%`, top: `${hall.takasagoY * 100}%` }}
          >
            高砂
          </span>
        </SpotPicker>
      </div>
      <p role="status" className="text-body">
        {count < 2
          ? '2か所そろうと、会場図に3Dを重ねて表示します。'
          : !solved
            ? '点が近すぎます。もっと離れた場所を選んでください。'
            : `会場図に3Dを重ねました。${
                count > 2 ? `点のずれは最大${solved.errorM.toFixed(1)}mです。` : ''
              }合っていれば保存してください。`}
      </p>
      <label className="check-row">
        <input type="checkbox" checked={flip} onChange={(e) => setFlip(e.target.checked)} />
        3Dの上下を反転する（卓や床が見えず、天井が見えるとき）
      </label>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className="btn-primary w-auto px-5"
          disabled={busy || !solved}
          onClick={() => solved && onSave(solved.alignment)}
        >
          この位置で保存
        </button>
        <button
          type="button"
          className="btn-ghost w-auto px-5"
          disabled={busy || splatSpots.length + hallSpots.length === 0}
          onClick={() => {
            setSplatSpots([]);
            setHallSpots([]);
          }}
        >
          点を消す
        </button>
      </div>
    </div>
  );
}

/**
 * 真上から見た図。タップした位置に番号の印を置き、印はドラッグか矢印キーで動かせる。
 * 会場の角をねらえるよう、枠の少し外のタップも端の点として受ける。
 */
function SpotPicker({
  name,
  title,
  aspect,
  image,
  spots,
  onChange,
  children,
}: {
  name: string;
  title: string;
  /** 幅 ÷ 奥行き */
  aspect: number;
  image: { src: string; alt: string } | null;
  spots: Spot[];
  onChange: (spots: Spot[]) => void;
  children?: React.ReactNode;
}) {
  const area = useRef<HTMLDivElement>(null);
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const at = (e: { clientX: number; clientY: number }): Spot => {
    const rect = area.current!.getBoundingClientRect();
    return {
      x: clamp((e.clientX - rect.left) / rect.width),
      y: clamp((e.clientY - rect.top) / rect.height),
    };
  };
  const move = (index: number, spot: Spot) =>
    onChange(spots.map((p, i) => (i === index ? spot : p)));
  return (
    <div className="space-y-3 px-4 pb-4">
      <p className="text-caption text-text-secondary">{title}</p>
      <div
        ref={area}
        className="relative w-full bg-field-filled-bg outline outline-border-mid"
        style={{ aspectRatio: aspect, maxWidth: `${70 * aspect}vh` }}
      >
        {image && (
          // その場で描いた画像（data URL）なので next/image は使わない
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image.src} alt={image.alt} className="absolute inset-0 h-full w-full" />
        )}
        {children}
        <button
          type="button"
          aria-label={`${name}に点を置く`}
          disabled={spots.length >= MAX_POINTS}
          className="absolute -inset-4 cursor-crosshair"
          // キーボードで押したとき（detail が 0）は中央に置き、矢印キーで動かしてもらう
          onClick={(e) => onChange([...spots, e.detail === 0 ? { x: 0.5, y: 0.5 } : at(e)])}
        />
        {spots.map((spot, i) => (
          <button
            key={i}
            type="button"
            aria-label={`${name}の点${i + 1}。矢印キーで動かせます`}
            className="absolute z-20 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none items-center justify-center"
            style={{ left: `${spot.x * 100}%`, top: `${spot.y * 100}%` }}
            onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) move(i, at(e));
            }}
            onKeyDown={(e) => {
              const step: Record<string, [number, number]> = {
                ArrowLeft: [-KEY_STEP, 0],
                ArrowRight: [KEY_STEP, 0],
                ArrowUp: [0, -KEY_STEP],
                ArrowDown: [0, KEY_STEP],
              };
              const by = step[e.key];
              if (!by) return;
              e.preventDefault();
              move(i, { x: clamp(spot.x + by[0]), y: clamp(spot.y + by[1]) });
            }}
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-primary/80 text-caption font-bold text-white shadow-sm">
              {i + 1}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
