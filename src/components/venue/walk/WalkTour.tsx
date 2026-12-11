'use client';

/**
 * 「3Dで歩く（試験）」（#440）。会場に splat（3D再構成）があるときだけボタンを出し、押すと
 * three.js ＋ Spark の画面（walkRuntime.ts）で会場を歩けるようにする。卓名・演出ピンは 360度ビューと同じもの。
 *
 * three と Spark は押したときだけ読み込む（他の画面の初回読み込みを増やさない）。
 * URL に `?debug=1` があるときだけ「fps を表示（確認用）」を出し、実機のスマホで 20fps 以上かを測れるようにする。
 * 画面は全画面の <dialog>（VR の画面と同じ作り）。Esc でも閉じる。
 */
import { useEffect, useId, useRef, useState } from 'react';

import type { PanoramaHall } from '@/lib/d1/panoramas';
import type { VrItems } from '@/lib/vrTour';
import { isWalkDebug, walkStart } from '@/lib/walkTour';

/** 歩き始める地点（会場図の座標）と表示の向き（会場図の方位、ラジアン） */
export interface WalkFrom {
  x: number;
  y: number;
  heading: number;
}

export function WalkTourButton({
  hall,
  items,
  from,
}: {
  hall: PanoramaHall;
  items: VrItems;
  /** 押したときの地点と向き。今の 360度ビューと同じところから始める */
  from: () => WalkFrom | null;
}) {
  const [open, setOpen] = useState<WalkFrom | null | false>(false);
  const button = useRef<HTMLButtonElement>(null);
  const splat = hall.splat;
  if (!splat) return null;
  return (
    <>
      <button
        ref={button}
        type="button"
        className="btn-secondary min-h-[44px]"
        onClick={() => setOpen(from())}
      >
        3Dで歩く（試験）
      </button>
      {open !== false && (
        <WalkTourView
          hall={hall}
          splatUrl={splat.url}
          sizeBytes={splat.sizeBytes}
          items={items}
          from={open}
          onClose={() => setOpen(false)}
          returnFocusRef={button}
        />
      )}
    </>
  );
}

function WalkTourView({
  hall,
  splatUrl,
  sizeBytes,
  items,
  from,
  onClose,
  returnFocusRef,
}: {
  hall: PanoramaHall;
  splatUrl: string;
  sizeBytes: number | null;
  items: VrItems;
  from: WalkFrom | null;
  onClose: () => void;
  returnFocusRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const titleId = useId();
  const fpsId = useId();
  const host = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [progress, setProgress] = useState<number | null>(null);
  const [debugFps] = useState(() =>
    typeof window !== 'undefined' ? isWalkDebug(window.location.search) : false,
  );
  const [showFps, setShowFps] = useState(false);
  const [fps, setFps] = useState<number | null>(null);
  const [dpr, setDpr] = useState<number | null>(null);
  const setButton = useRef<(forward: number) => void>(() => {});
  const setTurn = useRef<(turn: number) => void>(() => {});
  // 開いた時点のものだけを使う（後から props が変わっても画面を作り直さない）
  const initial = useRef({ hall, splatUrl, items, from, debugFps });

  useEffect(() => {
    const opened = dialog.current;
    const back = returnFocusRef.current;
    opened?.showModal();
    closeButton.current?.focus();
    return () => {
      opened?.close();
      back?.focus();
    };
  }, [returnFocusRef]);

  useEffect(() => {
    const { hall, splatUrl, items, from, debugFps } = initial.current;
    let alive = true;
    let dispose = () => {};
    (async () => {
      const { createWalkTour } = await import('./walkRuntime');
      if (!alive || !host.current) return;
      const view = createWalkTour(host.current, {
        hall,
        splatUrl,
        items,
        start: walkStart(hall, from),
        onProgress: (ratio) => alive && setProgress(ratio),
        onLoad: () => alive && setStatus('ready'),
        onError: (error) => {
          console.error('[WalkTour] 3Dデータを読み込めませんでした', error);
          if (alive) setStatus('failed');
        },
        ...(debugFps ? { onFps: (value: number) => alive && setFps(value) } : {}),
      });
      setButton.current = view.setButton;
      setTurn.current = view.setTurn;
      dispose = view.dispose;
      if (debugFps) setDpr(view.pixelRatio);
    })().catch((error) => {
      console.error('[WalkTour] 3Dの画面を開けませんでした', error);
      if (alive) setStatus('failed');
    });
    return () => {
      alive = false;
      setButton.current = () => {};
      setTurn.current = () => {};
      dispose();
    };
  }, []);

  const press = (forward: number) => setButton.current(forward);
  const turn = (direction: number) => setTurn.current(direction);

  return (
    <dialog
      ref={dialog}
      data-fullscreen
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="fixed inset-0 z-50 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden border-0 bg-black p-2 text-white"
    >
      <div className="flex h-full flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h2 id={titleId} className="text-body font-bold">
            3Dで歩く（試験）
          </h2>
          <p role="status" className="flex-1 text-label">
            {
              {
                loading: `3Dデータを読み込んでいます…${
                  progress !== null
                    ? `${Math.round(progress * 100)}%`
                    : sizeBytes
                      ? `（約${Math.round(sizeBytes / 1_000_000)}MB）`
                      : ''
                }`,
                ready: (
                  <>
                    {/* 指で操作する端末（スマホ・タブレット）では短い案内だけにする */}
                    <span className="pointer-coarse:hidden">
                      ドラッグで見回し、W・A・S・D か矢印キーで歩きます。
                    </span>
                    <span className="hidden pointer-coarse:inline">
                      指でなぞって見回し、下のボタンで歩きます。
                    </span>
                  </>
                ),
                failed: '3Dの画面を開けませんでした。時間をおいて開き直してください。',
              }[status]
            }
          </p>
          {debugFps && (
            <label htmlFor={fpsId} className="flex min-h-[44px] items-center gap-2 text-label">
              <input
                id={fpsId}
                type="checkbox"
                checked={showFps}
                onChange={(e) => setShowFps(e.target.checked)}
              />
              fps を表示（確認用）
            </label>
          )}
          <button
            ref={closeButton}
            type="button"
            className="min-h-[44px] rounded-button border border-white px-4"
            onClick={onClose}
          >
            閉じる
          </button>
        </div>
        <div className="relative min-h-0 flex-1">
          <div
            ref={host}
            role="application"
            aria-label="会場の3D表示。ドラッグで見回し、キーやボタンで歩きます"
            className="h-full w-full overflow-hidden rounded-card"
          />
          {debugFps && showFps && (
            <output
              aria-live="off"
              className="pointer-events-none absolute left-2 top-2 rounded bg-black/70 px-2 py-1 font-mono text-label"
            >
              {fps === null ? '-- fps' : `${fps.toFixed(1)} fps`}
              {dpr !== null && `（DPR ${dpr}）`}
            </output>
          )}
          <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-2">
            <HoldButton value={1} onPress={turn} label="左を向く">
              ◀ 左
            </HoldButton>
            <HoldButton value={1} onPress={press}>
              前へ
            </HoldButton>
            <HoldButton value={-1} onPress={press}>
              後ろへ
            </HoldButton>
            <HoldButton value={-1} onPress={turn} label="右を向く">
              右 ▶
            </HoldButton>
          </div>
        </div>
      </div>
    </dialog>
  );
}

/** 押している間だけ onPress(value) を保つボタン（歩く・向きを変える）。離す・指が外れると 0 に戻す */
function HoldButton({
  value,
  onPress,
  label,
  children,
}: {
  value: number;
  onPress: (value: number) => void;
  /** 見た目の文字が短いときの読み上げ名 */
  label?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      className="min-h-[44px] select-none whitespace-nowrap rounded-button bg-black/60 px-4 text-body"
      style={{ touchAction: 'none' }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture?.(e.pointerId);
        onPress(value);
      }}
      onPointerUp={() => onPress(0)}
      onPointerCancel={() => onPress(0)}
      onLostPointerCapture={() => onPress(0)}
    >
      {children}
    </button>
  );
}
