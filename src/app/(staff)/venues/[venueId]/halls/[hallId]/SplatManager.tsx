'use client';

/**
 * 会場の3D再構成（SPZ）の登録・差し替え・削除（#964）と、会場図への位置合わせ（#965）。
 * ファイルは SPLAT_PART_BYTES ずつ順に送り、最後にサーバーが形式と大きさを確かめて会場に結び付ける。
 */
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { ErrorSummary } from '@/components/ui/ErrorSummary';
import { WalkTourButton } from '@/components/venue/walk/WalkTour';
import { ApiCallError, api, handleApiError, type ApiErrorBody } from '@/lib/api/client';
import type { PanoramaHall } from '@/lib/d1/panoramas';
import {
  SPLAT_MAX_BYTES,
  SPLAT_NOT_SPZ,
  SPLAT_PART_BYTES,
  SPLAT_TOO_LARGE,
  isSpz,
  type SplatPart,
} from '@/lib/splat';

import { SplatAligner } from './SplatAligner';

const MB = 1024 * 1024;

export function SplatManager({ venueId, hall }: { venueId: string; hall: PanoramaHall }) {
  const router = useRouter();
  const url = `/api/venues/${venueId}/halls/${hall.id}/splat`;
  /** 送った割合（0〜100）。位置の保存中は 'align'、削除中は 'delete' */
  const [pending, setPending] = useState<number | 'align' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [aligning, setAligning] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const busy = pending !== null;

  async function run(task: () => Promise<string>) {
    setError(null);
    setNotice(null);
    try {
      setNotice(await task());
      router.refresh();
    } catch (e) {
      handleApiError(e, router, {
        onSummary: setError,
        // ファイルの断り（大きさ・形式）は理由をそのまま出す
        onFieldErrors: (fields) => fields.file && setError(fields.file),
      });
    } finally {
      setPending(null);
    }
  }

  async function upload(file: File) {
    const reason =
      file.size > SPLAT_MAX_BYTES
        ? SPLAT_TOO_LARGE
        : (await isSpz(file.stream()))
          ? null
          : SPLAT_NOT_SPZ;
    if (reason) {
      setNotice(null);
      setError(reason);
      return;
    }
    setPending(0);
    await run(async () => {
      const target = await api.post<{ splatId: string; uploadId: string }>(url);
      const parts: SplatPart[] = [];
      for (let at = 0; at < file.size; at += SPLAT_PART_BYTES) {
        const query = new URLSearchParams({ ...target, partNumber: String(parts.length + 1) });
        const response = await fetch(`${url}/parts?${query}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/octet-stream' },
          body: file.slice(at, at + SPLAT_PART_BYTES),
        });
        const json: unknown = await response.json().catch(() => ({}));
        if (!response.ok)
          throw new ApiCallError((json as { error?: ApiErrorBody }).error, response.status);
        parts.push(json as SplatPart);
        setPending(Math.round((Math.min(file.size, at + SPLAT_PART_BYTES) / file.size) * 100));
      }
      await api.put(url, { ...target, parts });
      setAligning(false);
      return '3Dを登録しました。会場図に合わせてください。';
    });
  }

  return (
    <section className="card space-y-3" aria-labelledby="hall-splat">
      <h2 id="hall-splat" className="text-body font-bold">
        会場の3D
      </h2>
      {notice && (
        <p role="status" className="banner-info">
          {notice}
        </p>
      )}
      <ErrorSummary message={error} />
      <p className="text-caption text-text-muted">
        会場をスキャンした3Dデータ（.spz、{SPLAT_MAX_BYTES / MB}MBまで）を登録します。
        {hall.splat?.sizeBytes != null && `登録済み ${(hall.splat.sizeBytes / MB).toFixed(1)}MB`}
      </p>
      <div className="flex flex-wrap gap-3">
        <label
          className={`${hall.splat ? 'btn-secondary' : 'btn-primary'} inline-flex w-auto cursor-pointer px-5`}
        >
          {typeof pending === 'number'
            ? `登録中…${pending}%`
            : hall.splat
              ? '3Dを差し替え'
              : '3Dを選んで登録'}
          <input
            type="file"
            accept=".spz"
            className="sr-only"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void upload(file);
            }}
          />
        </label>
        {hall.splat && (
          <>
            <button
              type="button"
              className="btn-secondary w-auto px-5"
              aria-expanded={aligning}
              disabled={busy}
              onClick={() => setAligning(!aligning)}
            >
              会場図に合わせる
            </button>
            <div>
              <WalkTourButton hall={hall} items={{ takasago: true }} from={() => null} />
            </div>
            {confirming ? (
              <span role="group" aria-label="3Dの削除の確認" className="flex flex-wrap gap-2">
                <span className="text-body text-danger">3Dを削除しますか？元に戻せません。</span>
                <button
                  type="button"
                  className="btn-secondary w-auto px-5"
                  disabled={busy}
                  onClick={() => {
                    setConfirming(false);
                    setAligning(false);
                    setPending('delete');
                    void run(async () => {
                      await api.del(url);
                      return '3Dを削除しました。';
                    });
                  }}
                >
                  削除する
                </button>
                <button
                  type="button"
                  className="btn-ghost w-auto px-5"
                  onClick={() => setConfirming(false)}
                >
                  やめる
                </button>
              </span>
            ) : (
              <button
                type="button"
                className="btn-ghost w-auto px-5"
                disabled={busy}
                onClick={() => setConfirming(true)}
              >
                3Dを削除
              </button>
            )}
          </>
        )}
      </div>
      {aligning && hall.splat && (
        <SplatAligner
          hall={hall}
          splat={hall.splat}
          busy={busy}
          onSave={(alignment) => {
            setPending('align');
            void run(async () => {
              await api.put(`${url}/alignment`, alignment);
              setAligning(false);
              return '3Dの位置を保存しました。「3Dで歩く（試験）」で確かめてください。';
            });
          }}
        />
      )}
    </section>
  );
}
