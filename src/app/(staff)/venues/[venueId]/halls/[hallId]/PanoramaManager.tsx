'use client';

/**
 * 360度写真の登録・地点の配置・地点間のつながり（#414）。
 *
 *   - 写真はブラウザーで長辺 6144px までの WebP に描き直してから送る（描き直しで Exif の位置情報も落ちる）
 *   - 地点は会場図（HallMap）の上で動かし、「地点を保存」で位置・高さなどを保存する
 *   - つながりは「近い地点同士をつなぐ」で作り、地点ごとに手で足し引きして「つながりを保存」で保存する
 *   - 地点には照明（通常・披露宴・暗転）ごとに写真を1枚ずつ登録・差し替えできる（#419）
 *   - 向きは「向きを合わせる」で写真を開き、写真の中の高砂をタップして保存する（#415）
 */
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';

import { HallMap } from '@/components/seating/HallMap';
import { ErrorSummary, FieldError } from '@/components/ui/ErrorSummary';
import { PanoramaTour, SEAT_MARKER_PREFIX } from '@/components/venue/PanoramaTour';
import { ApiCallError, api, handleApiError, type ApiErrorBody } from '@/lib/api/client';
import type { HallPanorama, PanoramaHall } from '@/lib/d1/panoramas';
import {
  PANORAMA_HEIGHT_MAX,
  PANORAMA_HEIGHT_MIN,
  PANORAMA_MAX_BYTES,
  PANORAMA_MAX_WIDTH,
  PANORAMA_VARIANTS,
  PANORAMA_VENUE_MAX_BYTES,
  autoLinks,
  linkKey,
  variantLabel,
  pointDirection,
  yawOffsetFromTap,
  type PanoramaLink,
  type PanoramaVariant,
} from '@/lib/panorama';

interface Props {
  venueId: string;
  hall: PanoramaHall;
  panoramas: HallPanorama[];
  links: PanoramaLink[];
  usedBytes: number;
}

const MB = 1024 * 1024;
const formatMb = (bytes: number) => `${(bytes / MB).toFixed(1)}MB`;
const clamp = (n: number) => Math.min(1, Math.max(0, n));
const sameLinks = (a: PanoramaLink[], b: PanoramaLink[]) =>
  a
    .map((l) => l.join(':'))
    .sort()
    .join() ===
  b
    .map((l) => l.join(':'))
    .sort()
    .join();

/** 写真を長辺 PANORAMA_MAX_WIDTH 以下の WebP に描き直す。正距円筒（横:縦 = 2:1）でなければ断る */
async function toWebp(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('写真を読み込めませんでした。JPEG・PNG・WebP の写真を選んでください');
  });
  try {
    if (Math.abs(bitmap.width / bitmap.height - 2) > 0.05)
      throw new Error('横:縦が2:1の360度写真を選んでください');
    const scale = Math.min(1, PANORAMA_MAX_WIDTH / bitmap.width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', 0.85),
    );
    if (!blob || blob.type !== 'image/webp')
      throw new Error('このブラウザーでは写真を変換できません。Chrome か Edge でお試しください');
    if (blob.size > PANORAMA_MAX_BYTES)
      throw new Error(`変換後の写真が${formatMb(PANORAMA_MAX_BYTES)}を超えました`);
    return blob;
  } finally {
    bitmap.close();
  }
}

export function PanoramaManager({ venueId, hall, panoramas, links: savedLinks, usedBytes }: Props) {
  const router = useRouter();
  const base = `/api/venues/${venueId}/halls/${hall.id}`;
  const [points, setPoints] = useState(panoramas);
  const [links, setLinks] = useState(savedLinks);
  const [selected, setSelected] = useState<string | null>(panoramas[0]?.id ?? null);
  const [pending, setPending] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);

  // 保存のあと router.refresh() で届いた値に合わせる。届くまでの間に動かした位置や
  // まだ保存していないつながりは、保存済みの値が変わっていなければ残す
  const [synced, setSynced] = useState({ panoramas, savedLinks });
  if (synced.panoramas !== panoramas || synced.savedLinks !== savedLinks) {
    const before = new Map(synced.panoramas.map((p) => [p.id, p]));
    const local = new Map(points.map((p) => [p.id, p]));
    setPoints(
      panoramas.map((p) => {
        const old = before.get(p.id);
        const mine = local.get(p.id);
        return old && mine && old.x === p.x && old.y === p.y ? { ...p, x: mine.x, y: mine.y } : p;
      }),
    );
    if (!sameLinks(synced.savedLinks, savedLinks)) setLinks(savedLinks);
    else {
      // 消えた地点につながる未保存の線は外す
      const ids = new Set(panoramas.map((p) => p.id));
      setLinks(links.filter(([a, b]) => ids.has(a) && ids.has(b)));
    }
    setSynced({ panoramas, savedLinks });
  }

  const names = useMemo(() => new Map(points.map((p, i) => [p.id, `地点${i + 1}`])), [points]);
  const current = points.find((p) => p.id === selected) ?? null;
  const linksDirty = !sameLinks(links, savedLinks);
  const activeTour = useMemo(() => {
    const active = panoramas.filter((p) => p.active);
    const ids = new Set(active.map((p) => p.id));
    return {
      hall,
      panoramas: active,
      links: savedLinks.filter(([a, b]) => ids.has(a) && ids.has(b)),
    };
  }, [hall, panoramas, savedLinks]);

  async function run(label: string, task: () => Promise<string>) {
    setPending(label);
    setSummary(null);
    setNotice(null);
    try {
      setNotice(await task());
      router.refresh();
    } catch (error) {
      if (error instanceof Error && !(error instanceof ApiCallError)) setSummary(error.message);
      else
        handleApiError(error, router, {
          onSummary: setSummary,
          // 写真の断り（大きさ・形式・撮影位置の情報）は理由をそのまま出す
          onFieldErrors: (fields) => fields.file && setSummary(fields.file),
        });
    } finally {
      setPending(null);
    }
  }

  /** WebP に描き直して送る。返ってきた地点を返す */
  async function sendPhoto(file: File, method: 'POST' | 'PUT', url: string) {
    const response = await fetch(url, {
      method,
      headers: { 'content-type': 'image/webp' },
      body: await toWebp(file),
    });
    const json: unknown = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new ApiCallError((json as { error?: ApiErrorBody }).error, response.status);
    return json as HallPanorama;
  }

  const upload = (file: File) =>
    run('upload', async () => {
      setSelected((await sendPhoto(file, 'POST', `${base}/panoramas`)).id);
      return '写真を登録しました。会場図の中央に置いたので、撮影した場所へ動かして保存してください。';
    });

  const togglePoint = (a: string, b: string) => {
    const key = linkKey(a, b).join(':');
    setLinks((prev) =>
      prev.some((l) => l.join(':') === key)
        ? prev.filter((l) => l.join(':') !== key)
        : [...prev, linkKey(a, b)],
    );
  };

  const busy = pending !== null;
  return (
    <div className="space-y-4">
      {notice && (
        <p role="status" className="banner-info">
          {notice}
        </p>
      )}
      <ErrorSummary message={summary} />

      <section className="card space-y-3" aria-labelledby="pano-upload">
        <h2 id="pano-upload" className="text-body font-bold">
          写真の登録
        </h2>
        <p className="text-caption text-text-muted">
          360度カメラで撮影した写真を選んで登録します。サイズを自動で調整し、撮影場所などの情報は残しません。式場の使用量{' '}
          {formatMb(usedBytes)} / {formatMb(PANORAMA_VENUE_MAX_BYTES)}
        </p>
        <label className="btn-primary inline-flex w-auto cursor-pointer px-5">
          {pending === 'upload' ? '登録中…' : '写真を選んで登録'}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void upload(file);
            }}
          />
        </label>
        <details className="text-caption text-text-muted">
          <summary className="min-h-11 cursor-pointer py-3">対応形式と詳しい仕様</summary>
          <p className="mt-1">
            横:縦＝2:1（正距円筒）の360度写真（JPEG・PNG・WebP）に対応しています。長辺
            {PANORAMA_MAX_WIDTH}px・{formatMb(PANORAMA_MAX_BYTES)}以下の WebP
            に自動で変換して保存します。
          </p>
        </details>
      </section>

      {points.length > 0 && (
        <section className="card space-y-3" aria-labelledby="pano-map">
          <h2 id="pano-map" className="text-body font-bold">
            地点とつながり
          </h2>
          <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)] lg:items-start lg:gap-6">
            <div className="min-w-0 space-y-3">
              <HallMap
                hall={hall.hallShape}
                hallSize={hall}
                tables={points.map((p) => ({
                  key: p.id,
                  name: names.get(p.id) ?? '',
                  capacity: 0,
                  shape: 'round' as const,
                  scale: 0.45,
                  x: p.x,
                  y: p.y,
                }))}
                selectedKey={selected}
                editable
                onSelect={setSelected}
                onMove={(key, x, y) =>
                  setPoints((prev) =>
                    prev.map((p) => (p.id === key ? { ...p, x: clamp(x), y: clamp(y) } : p)),
                  )
                }
                renderBody={(t) => (
                  <span className="text-[11px] font-bold">{t.name.replace('地点', '')}</span>
                )}
                describe={(t) => `${t.name}。矢印キーで動かせます`}
                tone={(t) => (points.find((p) => p.id === t.key)?.active ? undefined : 'dim')}
                underlay={
                  <svg
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 h-full w-full"
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                  >
                    {links.map(([a, b]) => {
                      const p = points.find((q) => q.id === a);
                      const q = points.find((r) => r.id === b);
                      return p && q ? (
                        <line
                          key={`${a}:${b}`}
                          x1={p.x * 100}
                          y1={p.y * 100}
                          x2={q.x * 100}
                          y2={q.y * 100}
                          stroke="currentColor"
                          strokeWidth={2}
                          vectorEffect="non-scaling-stroke"
                          className="text-primary"
                        />
                      ) : null;
                    })}
                  </svg>
                }
              />
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  className="btn-secondary w-auto px-5"
                  disabled={busy}
                  onClick={() =>
                    setLinks(
                      autoLinks(
                        points.filter((p) => p.active),
                        hall,
                      ),
                    )
                  }
                >
                  近い地点同士をつなぐ
                </button>
                <button
                  type="button"
                  className="btn-primary w-auto px-5"
                  disabled={busy || !linksDirty}
                  onClick={() =>
                    run('links', async () => {
                      await api.put(`${base}/panorama-links`, { links });
                      return 'つながりを保存しました。';
                    })
                  }
                >
                  {pending === 'links' ? '保存中…' : 'つながりを保存'}
                </button>
              </div>
            </div>
            <div className="min-w-0 border-t border-border-mid pt-3 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
              {current ? (
                <PointForm
                  key={current.id}
                  point={current}
                  name={names.get(current.id) ?? ''}
                  others={points.filter((p) => p.id !== current.id)}
                  names={names}
                  links={links}
                  busy={busy}
                  onToggleLink={(other) => togglePoint(current.id, other)}
                  onPutPhoto={(variant, file) =>
                    run(`photo-${variant}`, async () => {
                      const replaced = current.photos.some((f) => f.variant === variant);
                      await sendPhoto(
                        file,
                        'PUT',
                        `${base}/panoramas/${current.id}/photos/${variant}`,
                      );
                      return `${names.get(current.id)}の${variantLabel(variant)}の写真を${replaced ? '差し替えました' : '登録しました'}。`;
                    })
                  }
                  onDeletePhoto={(variant) =>
                    run(`photo-${variant}`, async () => {
                      await api.del(`${base}/panoramas/${current.id}/photos/${variant}`);
                      return `${names.get(current.id)}の${variantLabel(variant)}の写真を削除しました。`;
                    })
                  }
                  calibration={
                    <YawCalibration
                      hall={hall}
                      point={current}
                      busy={busy}
                      onSave={(yawOffset) =>
                        run('yaw', async () => {
                          await api.put(`${base}/panoramas/${current.id}/yaw-offset`, {
                            yawOffset,
                          });
                          return `${names.get(current.id)}の向きを保存しました。高砂の印が写真の高砂に重なっているか確かめてください。`;
                        })
                      }
                    />
                  }
                  onSave={(values) =>
                    run('save', async () => {
                      await api.patch(`${base}/panoramas/${current.id}`, {
                        x: current.x,
                        y: current.y,
                        ...values,
                      });
                      return `${names.get(current.id)}を保存しました。`;
                    })
                  }
                  onDelete={() =>
                    run('delete', async () => {
                      await api.del(`${base}/panoramas/${current.id}`);
                      setSelected(null);
                      return `${names.get(current.id)}を削除しました。`;
                    })
                  }
                />
              ) : (
                <p className="text-caption text-text-muted">
                  会場図から地点を選ぶと、写真や位置を設定できます。
                </p>
              )}
            </div>
          </div>
        </section>
      )}

      {activeTour.panoramas.length > 0 && (
        <section className="card space-y-3" aria-labelledby="pano-preview">
          <h2 id="pano-preview" className="text-body font-bold">
            新郎新婦に見える画面
          </h2>
          {preview ? (
            <PanoramaTour tour={activeTour} />
          ) : (
            <button
              type="button"
              className="btn-secondary w-auto px-5"
              onClick={() => setPreview(true)}
            >
              360度で確認する
            </button>
          )}
        </section>
      )}
    </div>
  );
}

function PointForm({
  point,
  name,
  others,
  names,
  links,
  busy,
  onToggleLink,
  onPutPhoto,
  onDeletePhoto,
  onSave,
  onDelete,
  calibration,
}: {
  point: HallPanorama;
  name: string;
  others: HallPanorama[];
  names: Map<string, string>;
  links: PanoramaLink[];
  busy: boolean;
  onToggleLink: (other: string) => void;
  onPutPhoto: (variant: PanoramaVariant, file: File) => void;
  onDeletePhoto: (variant: PanoramaVariant) => void;
  onSave: (values: { heightM: number; capturedAt: string | null; active: boolean }) => void;
  onDelete: () => void;
  calibration: React.ReactNode;
}) {
  const prefix = `pano-${point.id}`;
  const [height, setHeight] = useState(String(point.heightM));
  const [capturedAt, setCapturedAt] = useState(point.capturedAt ?? '');
  const [active, setActive] = useState(point.active);
  // 削除は元に戻せないので、その場で確認を出す（window.confirm は E2E で扱いにくいので使わない）
  const [confirming, setConfirming] = useState<PanoramaVariant | 'point' | null>(null);
  const heightM = Number(height);
  const heightError =
    height.trim() === '' || !(heightM >= PANORAMA_HEIGHT_MIN && heightM <= PANORAMA_HEIGHT_MAX)
      ? `${PANORAMA_HEIGHT_MIN}〜${PANORAMA_HEIGHT_MAX}mで入力してください`
      : null;
  const linked = (other: string) =>
    links.some((l) => l.join(':') === linkKey(point.id, other).join(':'));

  return (
    <form
      method="post"
      aria-label={`${name}の設定`}
      className="space-y-3"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!heightError) onSave({ heightM, capturedAt: capturedAt || null, active });
      }}
    >
      <h3 className="text-body font-bold">{name}</h3>
      <ul aria-label="照明ごとの写真" className="grid gap-3 sm:grid-cols-3">
        {PANORAMA_VARIANTS.map((v) => {
          const photo = point.photos.find((f) => f.variant === v.id);
          return (
            <li key={v.id} className="space-y-2">
              <p className="text-body font-bold">{v.label}</p>
              {photo ? (
                // 地点を見分けるための縮小表示
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={photo.imageUrl}
                  alt={`${name}の${v.label}の360度写真`}
                  loading="lazy"
                  className="aspect-[2/1] w-full rounded-card object-cover"
                />
              ) : (
                <div className="flex aspect-[2/1] w-full items-center justify-center rounded-card border border-dashed border-border-mid text-caption text-text-muted">
                  未登録
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <label className="btn-secondary inline-flex w-auto cursor-pointer px-4">
                  {photo ? '差し替え' : '登録'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    aria-label={`${name}の${v.label}の写真を${photo ? '差し替え' : '登録'}`}
                    disabled={busy}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) onPutPhoto(v.id, file);
                    }}
                  />
                </label>
                {photo &&
                  point.photos.length > 1 &&
                  (confirming === v.id ? (
                    <span role="group" aria-label={`${name}の${v.label}の写真の削除の確認`}>
                      <span className="text-body text-danger">
                        {name}の{v.label}の写真を削除しますか？元に戻せません。
                      </span>
                      <button
                        type="button"
                        className="btn-ghost w-auto px-4"
                        disabled={busy}
                        aria-label={`${name}の${v.label}の写真を削除する`}
                        onClick={() => {
                          setConfirming(null);
                          onDeletePhoto(v.id);
                        }}
                      >
                        削除する
                      </button>
                      <button
                        type="button"
                        className="btn-ghost w-auto px-4"
                        disabled={busy}
                        onClick={() => setConfirming(null)}
                      >
                        やめる
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="btn-ghost w-auto px-4"
                      disabled={busy}
                      aria-label={`${name}の${v.label}の写真を削除`}
                      onClick={() => setConfirming(v.id)}
                    >
                      削除
                    </button>
                  ))}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="text-caption text-text-muted">
        左から{Math.round(point.x * 100)}%・上から{Math.round(point.y * 100)}%（会場図で動かせます）
      </p>
      <div className="flex flex-wrap gap-4">
        <div>
          <label htmlFor={`${prefix}-height`} className="field-label">
            カメラの高さ
          </label>
          <div className="flex items-center gap-2">
            <input
              id={`${prefix}-height`}
              type="number"
              inputMode="decimal"
              className="field w-28"
              step={0.1}
              min={PANORAMA_HEIGHT_MIN}
              max={PANORAMA_HEIGHT_MAX}
              value={height}
              onChange={(e) => setHeight(e.target.value)}
              {...(heightError
                ? { 'aria-invalid': true, 'aria-describedby': `${prefix}-height-error` }
                : {})}
            />
            <span className="text-body text-text-secondary">m</span>
          </div>
          <FieldError id={`${prefix}-height-error`} message={heightError ?? undefined} />
        </div>
        <div>
          <label htmlFor={`${prefix}-captured`} className="field-label">
            撮影日（任意）
          </label>
          <input
            id={`${prefix}-captured`}
            type="date"
            className="field"
            value={capturedAt}
            onChange={(e) => setCapturedAt(e.target.value)}
          />
        </div>
      </div>
      {calibration}
      <label className="flex items-center gap-2 text-body">
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
        新郎新婦に見せる
      </label>
      {others.length > 0 && (
        <fieldset>
          <legend className="field-label">つながる地点</legend>
          <div className="flex flex-wrap gap-4">
            {others.map((o) => (
              <label key={o.id} className="flex items-center gap-2 text-body">
                <input type="checkbox" checked={linked(o.id)} onChange={() => onToggleLink(o.id)} />
                {names.get(o.id)}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <div className="flex flex-wrap gap-3">
        <button type="submit" className="btn-primary w-auto px-5" disabled={busy}>
          地点を保存
        </button>
        {confirming === 'point' ? (
          <span role="group" aria-label={`${name}の削除の確認`} className="flex flex-wrap gap-2">
            <span className="text-body text-danger">
              {name}を写真ごと削除しますか？元に戻せません。
            </span>
            <button
              type="button"
              className="btn-secondary w-auto px-5"
              disabled={busy}
              onClick={() => {
                setConfirming(null);
                onDelete();
              }}
            >
              削除する
            </button>
            <button
              type="button"
              className="btn-ghost w-auto px-5"
              disabled={busy}
              onClick={() => setConfirming(null)}
            >
              やめる
            </button>
          </span>
        ) : (
          <button
            type="button"
            className="btn-secondary w-auto px-5"
            disabled={busy}
            onClick={() => setConfirming('point')}
          >
            地点を削除
          </button>
        )}
      </div>
    </form>
  );
}

/**
 * 向きの補正（#415）。この地点の写真だけを開き、写真の中の高砂をタップすると、そのタップの向きと
 * 会場図の上の高砂の向きの差を yaw_offset として保存する。保存後は高砂の印が写真の高砂に重なる。
 */
function YawCalibration({
  hall,
  point,
  busy,
  onSave,
}: {
  hall: PanoramaHall;
  point: HallPanorama;
  busy: boolean;
  onSave: (yawOffset: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const tour = useMemo(() => ({ hall, panoramas: [point], links: [] }), [hall, point]);
  const markers = useCallback(
    (p: HallPanorama) => {
      const { yaw, pitch } = pointDirection(p, { x: hall.takasagoX, y: hall.takasagoY }, hall);
      const el = document.createElement('div');
      el.className = 'seat-marker seat-marker--takasago';
      el.append(Object.assign(document.createElement('strong'), { textContent: '高砂' }));
      return [
        {
          id: `${SEAT_MARKER_PREFIX}takasago`,
          element: el,
          position: { yaw, pitch },
          anchor: 'bottom center',
        },
      ];
    },
    [hall],
  );
  const onPick = useCallback(
    (p: HallPanorama, photoYaw: number) => {
      if (busy) return;
      const offset = yawOffsetFromTap(p, hall, photoYaw);
      if (offset !== null) onSave(offset);
    },
    [busy, hall, onSave],
  );
  const onTakasago = point.x === hall.takasagoX && point.y === hall.takasagoY;

  if (!open)
    return (
      <button
        type="button"
        className="btn-secondary w-auto self-start px-5"
        disabled={busy || onTakasago}
        onClick={() => setOpen(true)}
      >
        向きを合わせる
      </button>
    );
  return (
    <div className="space-y-2">
      <p className="text-body">写真の中の高砂の中心をタップしてください。</p>
      <PanoramaTour tour={tour} markers={markers} onPick={onPick} />
      <button type="button" className="btn-secondary w-auto px-5" onClick={() => setOpen(false)}>
        閉じる
      </button>
    </div>
  );
}
