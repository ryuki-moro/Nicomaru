'use client';

/**
 * 会場（ホール）の一覧と、登録・変更のフォーム（#412）。
 * 高砂の位置は割合（0〜1）で保存し、画面では「左から◯%・上から◯%」で入力する。
 * 図面の写真を選ぶと、AI が読み取った値を下書きとして入れる（#789）。
 */
import Link from '@/components/Link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { HallMap } from '@/components/seating/HallMap';
import { ErrorSummary, FieldError } from '@/components/ui/ErrorSummary';
import type { HallPlanDraft } from '@/lib/ai/hallPlan';
import { api, handleApiError } from '@/lib/api/client';
import type { VenueHall } from '@/lib/d1/halls';
import {
  HALL_METERS_MAX,
  HALL_METERS_MIN,
  HALL_NAME_MAX,
  HALL_SHAPES,
  HALL_SHAPE_LABEL,
  HALL_SHAPE_NOTE,
  TAKASAGO_X_DEFAULT,
  TAKASAGO_Y_DEFAULT,
  type HallShape,
} from '@/lib/seating/layout';

interface Props {
  venueId: string;
  halls: VenueHall[];
}

const formatMeters = (n: number) => `${Number(n.toFixed(2))}m`;

/** 図面の長辺。AI に渡す前に縮め、送る量を抑える */
const PLAN_MAX_SIDE = 1600;

/** 図面の写真を長辺 PLAN_MAX_SIDE 以下の JPEG（data URI）に描き直す */
async function toPlanImage(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('写真を読み込めませんでした。JPEG・PNG・WebP の写真を選んでください');
  });
  try {
    const scale = Math.min(1, PLAN_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d')!;
    // 透過した PNG は JPEG にすると黒く潰れるので、白を下に敷く
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    bitmap.close();
  }
}

export function HallManager({ venueId, halls }: Props) {
  // 開いているフォーム: 'new' は登録、それ以外は変更する会場の id
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const done = (message: string) => {
    setOpen(null);
    setNotice(message);
  };

  return (
    <div className="space-y-3">
      {open !== 'new' && (
        <div className="flex justify-end">
          <button
            type="button"
            className="btn-primary w-auto px-5"
            onClick={() => {
              setNotice(null);
              setOpen('new');
            }}
          >
            会場を追加
          </button>
        </div>
      )}
      {notice && (
        <p role="status" className="banner-info">
          {notice}
        </p>
      )}
      {halls.length === 0 && open !== 'new' && (
        <p className="text-body text-text-muted">まだ会場はありません。</p>
      )}
      <ul className="space-y-3">
        {halls.map((hall) => (
          <li key={hall.id} className="card space-y-3">
            {open === hall.id ? (
              <HallForm
                venueId={venueId}
                hall={hall}
                onCancel={() => setOpen(null)}
                onSaved={() => done(`「${hall.name}」の変更を保存しました。`)}
              />
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="flex flex-wrap items-center gap-2 text-body font-bold">
                    {hall.name}
                    <span className={`badge ${hall.active ? 'badge-success' : 'badge-neutral'}`}>
                      {hall.active ? '利用中' : '停止中'}
                    </span>
                  </p>
                  <p className="text-label text-text-secondary">
                    {HALL_SHAPE_LABEL[hall.hallShape]}・幅{formatMeters(hall.widthM)}×奥行き
                    {formatMeters(hall.depthM)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-3">
                  <Link
                    href={`/venues/${venueId}/halls/${hall.id}`}
                    className="btn-secondary w-auto px-5 text-center"
                    aria-label={`${hall.name}の360度写真`}
                  >
                    360度写真
                  </Link>
                  <button
                    type="button"
                    className="btn-secondary w-auto px-5"
                    aria-label={`${hall.name}を変更`}
                    onClick={() => {
                      setNotice(null);
                      setOpen(hall.id);
                    }}
                  >
                    変更
                  </button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      {open === 'new' && (
        <div className="card">
          <HallForm
            venueId={venueId}
            onCancel={() => setOpen(null)}
            onSaved={(name) => done(`「${name}」を登録しました。`)}
          />
        </div>
      )}
    </div>
  );
}

function HallForm({
  venueId,
  hall,
  onCancel,
  onSaved,
}: {
  venueId: string;
  hall?: VenueHall;
  onCancel: () => void;
  onSaved: (name: string) => void;
}) {
  const router = useRouter();
  const prefix = hall ? `hall-${hall.id}` : 'hall-new';
  const [name, setName] = useState(hall?.name ?? '');
  const [hallShape, setHallShape] = useState<HallShape>(hall?.hallShape ?? 'wide');
  const [widthM, setWidthM] = useState(hall ? String(hall.widthM) : '');
  const [depthM, setDepthM] = useState(hall ? String(hall.depthM) : '');
  // 保存済みの値を丸めずに％で出す（toFixed は 0.07×100 のような誤差を消すため）
  const percent = (ratio: number) => String(Number((ratio * 100).toFixed(4)));
  const [takasagoX, setTakasagoX] = useState(percent(hall?.takasagoX ?? TAKASAGO_X_DEFAULT));
  const [takasagoY, setTakasagoY] = useState(percent(hall?.takasagoY ?? TAKASAGO_Y_DEFAULT));
  const [active, setActive] = useState(hall?.active ?? true);
  const [pending, setPending] = useState(false);
  const [reading, setReading] = useState(false);
  const [readNotice, setReadNotice] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function readPlan(file: File) {
    setReading(true);
    setSummary(null);
    setReadNotice(null);
    try {
      const image = await toPlanImage(file).catch((error: Error) => {
        setSummary(error.message);
        return null;
      });
      if (!image) return;
      const draft = await api.post<HallPlanDraft>(`/api/venues/${venueId}/halls/read-plan`, {
        image,
      });
      // 読み取れた項目だけ入れ、ほかは今の値のまま残す
      if (draft.name) setName(draft.name);
      if (draft.hallShape) setHallShape(draft.hallShape);
      if (draft.widthM !== null) setWidthM(String(draft.widthM));
      if (draft.depthM !== null) setDepthM(String(draft.depthM));
      if (draft.takasagoX !== null) setTakasagoX(String(draft.takasagoX));
      if (draft.takasagoY !== null) setTakasagoY(String(draft.takasagoY));
      setReadNotice(
        Object.values(draft).some((v) => v !== null)
          ? '図面から読み取った値を入れました。図で確かめてから保存してください。'
          : '図面から読み取れませんでした。手で入力してください。',
      );
    } catch (error) {
      handleApiError(error, router, {
        onSummary: setSummary,
        // 写真の形式・大きさの断りは項目の欄が無いので、サマリに出す
        onFieldErrors: (errors) => errors.image && setSummary(errors.image),
      });
    } finally {
      setReading(false);
    }
  }

  // 空欄は NaN のまま送り、サーバーの入力チェックで項目の下に出す
  const toNumber = (value: string) => (value.trim() === '' ? NaN : Number(value));
  const values = {
    widthM: toNumber(widthM),
    depthM: toNumber(depthM),
    takasagoX: toNumber(takasagoX) / 100,
    takasagoY: toNumber(takasagoY) / 100,
  };
  const previewReady =
    values.widthM >= HALL_METERS_MIN &&
    values.widthM <= HALL_METERS_MAX &&
    values.depthM >= HALL_METERS_MIN &&
    values.depthM <= HALL_METERS_MAX &&
    values.takasagoX >= 0 &&
    values.takasagoX <= 1 &&
    values.takasagoY >= 0 &&
    values.takasagoY <= 1;

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setSummary(null);
    setFieldErrors({});
    const body = {
      name: name.trim(),
      hallShape,
      // JSON は NaN を送れないので、数字でないときは null にしてサーバーで断らせる
      ...Object.fromEntries(
        Object.entries(values).map(([key, n]) => [key, Number.isFinite(n) ? n : null]),
      ),
      active,
    };
    try {
      const saved = hall
        ? await api.patch<VenueHall>(`/api/venues/${venueId}/halls/${hall.id}`, body)
        : await api.post<VenueHall>(`/api/venues/${venueId}/halls`, body);
      onSaved(saved.name);
      router.refresh();
    } catch (error) {
      handleApiError(error, router, { onSummary: setSummary, onFieldErrors: setFieldErrors });
    } finally {
      setPending(false);
    }
  }

  const a11y = (field: string) =>
    fieldErrors[field]
      ? { 'aria-invalid': true as const, 'aria-describedby': `${prefix}-${field}-error` }
      : {};
  const numberField = (
    field: string,
    label: string,
    value: string,
    setValue: (v: string) => void,
    unit: string,
    range: { min: number; max: number; step: number },
    required = false,
  ) => (
    <div>
      <label htmlFor={`${prefix}-${field}`} className="field-label">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <input
          id={`${prefix}-${field}`}
          type="number"
          inputMode="decimal"
          className="field w-32"
          value={value}
          min={range.min}
          max={range.max}
          step={range.step}
          onChange={(e) => setValue(e.target.value)}
          required={required}
          {...a11y(field)}
        />
        <span className="text-body text-text-secondary">{unit}</span>
      </div>
      <FieldError id={`${prefix}-${field}-error`} message={fieldErrors[field]} />
    </div>
  );

  return (
    <form
      method="post"
      onSubmit={handleSubmit}
      className="space-y-4"
      aria-label={hall ? `${hall.name}の変更` : '会場の登録'}
      noValidate
    >
      <h2 className="text-body font-bold">{hall ? `${hall.name}の変更` : '会場の登録'}</h2>
      <ErrorSummary message={summary} />
      <fieldset disabled={pending || reading} className="space-y-4">
        <legend className="sr-only">会場の情報</legend>
        <div className="space-y-2">
          <label
            className={`btn-secondary inline-flex w-auto cursor-pointer px-5 ${reading ? 'opacity-60' : ''}`}
          >
            {reading ? '図面を読み取り中…' : '図面の写真から読み取る'}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              disabled={pending || reading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void readPlan(file);
              }}
            />
          </label>
          {readNotice && (
            <p role="status" className="text-label text-text-secondary">
              {readNotice}
            </p>
          )}
        </div>
        <div>
          <label htmlFor={`${prefix}-name`} className="field-label">
            会場名（必須）
          </label>
          <input
            id={`${prefix}-name`}
            className="field"
            value={name}
            maxLength={HALL_NAME_MAX}
            onChange={(e) => setName(e.target.value)}
            required
            {...a11y('name')}
          />
          <FieldError id={`${prefix}-name-error`} message={fieldErrors.name} />
        </div>

        <fieldset>
          <legend className="field-label">会場の形</legend>
          <div className="flex flex-wrap gap-4">
            {HALL_SHAPES.map((value) => (
              <label key={value} className="flex items-center gap-2 text-body">
                <input
                  type="radio"
                  name={`${prefix}-shape`}
                  className="h-4 w-4 accent-primary"
                  checked={hallShape === value}
                  onChange={() => setHallShape(value)}
                />
                {HALL_SHAPE_LABEL[value]}
                <span className="text-caption text-text-muted">（{HALL_SHAPE_NOTE[value]}）</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-wrap gap-4">
          {numberField(
            'widthM',
            '幅（左右・必須）',
            widthM,
            setWidthM,
            'm',
            { min: HALL_METERS_MIN, max: HALL_METERS_MAX, step: 0.1 },
            true,
          )}
          {numberField(
            'depthM',
            '奥行き（高砂から入口・必須）',
            depthM,
            setDepthM,
            'm',
            { min: HALL_METERS_MIN, max: HALL_METERS_MAX, step: 0.1 },
            true,
          )}
        </div>

        <div className="flex flex-wrap gap-4">
          {numberField('takasagoX', '高砂の位置（左から）', takasagoX, setTakasagoX, '%', {
            min: 0,
            max: 100,
            step: 1,
          })}
          {numberField('takasagoY', '高砂の位置（上から）', takasagoY, setTakasagoY, '%', {
            min: 0,
            max: 100,
            step: 1,
          })}
        </div>

        {previewReady && (
          <HallMap
            hall={hallShape}
            hallSize={{ hallShape, ...values }}
            tables={[]}
            selectedKey={null}
            editable={false}
            onSelect={() => {}}
            compact
          />
        )}

        {hall && (
          <label className="check-row">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            利用中（外すと案件の「編集」で選べなくなります）
          </label>
        )}
      </fieldset>

      <div className="flex flex-wrap gap-3">
        <button type="submit" className="btn-primary w-auto px-5" disabled={pending}>
          {pending ? '保存中…' : hall ? '変更を保存' : '登録する'}
        </button>
        <button
          type="button"
          className="btn-secondary w-auto px-5"
          onClick={onCancel}
          disabled={pending}
        >
          やめる
        </button>
      </div>
    </form>
  );
}
