'use client';

/**
 * 会場（ホール）の一覧と、登録・変更のフォーム（#412）。
 * 高砂の位置は割合（0〜1）で保存し、画面では「左から◯%・上から◯%」で入力する。
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { HallMap } from '@/components/seating/HallMap';
import { ErrorSummary, FieldError } from '@/components/ui/ErrorSummary';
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
      {open === 'new' ? (
        <div className="card">
          <HallForm
            venueId={venueId}
            onCancel={() => setOpen(null)}
            onSaved={(name) => done(`「${name}」を登録しました。`)}
          />
        </div>
      ) : (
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
  const [summary, setSummary] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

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
          {...a11y(field)}
        />
        <span className="text-body text-text-secondary">{unit}</span>
      </div>
      <FieldError id={`${prefix}-${field}-error`} message={fieldErrors[field]} />
    </div>
  );

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-4"
      aria-label={hall ? `${hall.name}の変更` : '会場の登録'}
      noValidate
    >
      <h2 className="text-body font-bold">{hall ? `${hall.name}の変更` : '会場の登録'}</h2>
      <ErrorSummary message={summary} />
      <fieldset disabled={pending} className="space-y-4">
        <legend className="sr-only">会場の情報</legend>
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
          {numberField('widthM', '幅（左右・必須）', widthM, setWidthM, 'm', {
            min: HALL_METERS_MIN,
            max: HALL_METERS_MAX,
            step: 0.1,
          })}
          {numberField('depthM', '奥行き（高砂から入口・必須）', depthM, setDepthM, 'm', {
            min: HALL_METERS_MIN,
            max: HALL_METERS_MAX,
            step: 0.1,
          })}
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
          <label className="flex items-center gap-2 text-body">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            利用中（外すと案件変更で選べなくなります）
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
