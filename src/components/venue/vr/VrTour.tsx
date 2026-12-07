'use client';

/**
 * 「VRで見る」（#438）。WebXR の immersive-vr に対応した端末（Quest・Vision Pro）だけにボタンを出し、
 * 押すと three.js の専用画面（vrRuntime.ts）で写真・卓名・演出ピン・地点の矢印を没入表示する。
 * iPhone・ゴーグルの無い PC では isSessionSupported が false なので、ボタンを出さない。
 *
 * requestSession はボタンを押した操作の中で呼ぶ必要があるので、three の読み込み（動的 import）を待たずに
 * 先に呼ぶ。始められなかったとき（許可しなかった等）は、同じ画面をゴーグルなしで見せ、そう知らせる。
 * ゴーグルを外して没入表示が終わったら、画面も閉じて元の 360度ビューへ戻る。
 * 画面は全画面の <dialog>（共通の Modal はカードの幅に収めるので使わない）。Esc でも閉じる。
 */
import { useEffect, useId, useRef, useState } from 'react';

import type { PanoramaTourData } from '@/lib/d1/panoramas';
import type { PanoramaVariant } from '@/lib/panorama';
import { isVrSupported, pointName, type VrItems } from '@/lib/vrTour';

export interface VrStart {
  panoramaId: string;
  /** 表示の向き（会場図の向き） */
  yaw: number;
  variant: PanoramaVariant;
}

type Navigator = { xr?: XRSystem };

/** WebXR の immersive-vr に対応しているか。判定が済むまでは false */
export function useVrSupported() {
  const [supported, setSupported] = useState(false);
  useEffect(() => {
    let alive = true;
    isVrSupported((navigator as Navigator).xr).then((ok) => alive && setSupported(ok));
    return () => {
      alive = false;
    };
  }, []);
  return supported;
}

export function VrTourButton({
  tour,
  items,
  start,
}: {
  tour: PanoramaTourData;
  items: VrItems;
  /** 押したときの地点・向き・照明。今の 360度ビューと同じところから始める */
  start: () => VrStart | null;
}) {
  const supported = useVrSupported();
  const [open, setOpen] = useState<(VrStart & { session: Promise<XRSession | null> }) | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  if (!supported) return null;
  return (
    <>
      <button
        ref={button}
        type="button"
        className="btn-secondary min-h-[44px]"
        onClick={() => {
          const at = start();
          const xr = (navigator as Navigator).xr;
          if (!at || !xr) return;
          // 押した操作の中で求める（three の読み込みを待つと、端末が操作から外れたとみなして断る）
          const session = xr.requestSession('immersive-vr').catch((error: unknown) => {
            console.error('[VrTour] VRを始められませんでした', error);
            return null;
          });
          setOpen({ ...at, session });
        }}
      >
        VRで見る
      </button>
      {open && (
        <VrTourView
          tour={tour}
          items={items}
          start={open}
          session={open.session}
          onClose={() => setOpen(null)}
          returnFocusRef={button}
        />
      )}
    </>
  );
}

function VrTourView({
  tour,
  items,
  start,
  session,
  onClose,
  returnFocusRef,
}: {
  tour: PanoramaTourData;
  items: VrItems;
  start: VrStart;
  session: Promise<XRSession | null>;
  onClose: () => void;
  returnFocusRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const titleId = useId();
  const host = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [status, setStatus] = useState<'starting' | 'xr' | 'flat' | 'failed'>('starting');
  const [here, setHere] = useState(start.panoramaId);
  // 開いた時点のものだけを使う（後から props が変わっても画面を作り直さない）
  const initial = useRef({ tour, items, start, session, onClose });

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
    const { tour, items, start, session, onClose } = initial.current;
    let alive = true;
    let dispose = () => {};
    (async () => {
      const { createVrTour } = await import('./vrRuntime');
      if (!alive || !host.current) return;
      const view = createVrTour(host.current, {
        tour,
        items,
        startId: start.panoramaId,
        startYaw: start.yaw,
        variant: start.variant,
        onMove: (id) => alive && setHere(id),
      });
      dispose = view.dispose;
      const xrSession = await session;
      if (!alive) return;
      if (!xrSession) {
        setStatus('flat');
        return;
      }
      await view.enterXr(xrSession, onClose);
      if (alive) setStatus('xr');
    })().catch((error) => {
      console.error('[VrTour] VRの画面を開けませんでした', error);
      if (alive) setStatus('failed');
    });
    return () => {
      alive = false;
      dispose();
      // 初期化の途中で閉じたときも、求めたセッションを終える（終了済みなら何もしない）
      session.then((s) => s?.end()).catch(() => {});
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="fixed inset-0 z-50 m-0 h-full max-h-none w-full max-w-none border-0 bg-black p-2 text-white"
    >
      <div className="flex h-full flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h2 id={titleId} className="text-body font-bold">
            VRで見る（{pointName(tour, here)}）
          </h2>
          <p role="status" className="flex-1 text-label">
            {
              {
                starting: 'ゴーグルでの表示を始めています…',
                xr: 'ゴーグルで表示しています。矢印を選ぶと地点を移れます。',
                flat: 'ゴーグルで表示を始められませんでした。この画面ではドラッグで見回し、矢印を押すと地点を移れます。',
                failed: 'VRの画面を開けませんでした。時間をおいて開き直してください。',
              }[status]
            }
          </p>
          <button
            ref={closeButton}
            type="button"
            className="min-h-[44px] rounded-button border border-white px-4"
            onClick={onClose}
          >
            閉じる
          </button>
        </div>
        <div
          ref={host}
          role="application"
          aria-label="VRの360度ビュー。ドラッグで見回し、矢印で地点を移動します"
          className="min-h-0 flex-1 overflow-hidden rounded-card"
        />
      </div>
    </dialog>
  );
}
