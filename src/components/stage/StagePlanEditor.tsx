'use client';

/**
 * 演出ピン（couple 向け、#417）。会場図と360度写真の上にピンを置き、動かし、提出する。
 *
 *   - ピンは会場図の座標で持つ。会場図ではドラッグ・矢印キーで、写真では「写真で位置を決める」のあと床を押して動かす
 *   - 入場ルートは点列。選ぶと途中の点が会場図に出て、それぞれ動かせる
 *   - 二人が同時に編集したときは、保存時の版（version）の食い違いで 409 になる（席次と同じ）
 *   - 提出すると、プランナーが確定するか修正をお願いするまで変更できない
 */
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { HallMap } from '@/components/seating/HallMap';
import { StagePanorama } from '@/components/stage/StagePanorama';
import { ErrorSummary } from '@/components/ui/ErrorSummary';
import { UnsavedLeaveGuard } from '@/components/ui/UnsavedLeaveGuard';
import { ApiCallError, api, handleApiError } from '@/lib/api/client';
import type { PanoramaTourData } from '@/lib/d1/panoramas';
import type { HallSize } from '@/lib/seating/layout';
import {
  STAGE_LABEL_MAX,
  STAGE_NOTE_MAX,
  STAGE_PIN_DEFAULT_HEIGHT,
  STAGE_PIN_HEIGHT_MAX,
  STAGE_PIN_KIND_LABEL,
  STAGE_PIN_KINDS,
  STAGE_PIN_MARK,
  STAGE_PINS_MAX,
  STAGE_ROUTE_POINTS_MAX,
  type StagePin,
  type StagePinKind,
  type StagePlan,
  type StagePoint,
  freePinSpot,
} from '@/lib/stage';
import { StageRoutes } from './StageRoutes';

interface Props {
  caseId: string;
  plan: StagePlan;
  hallSize: HallSize;
  /** 会場の360度写真。無ければ会場図だけ */
  tour: PanoramaTourData | null;
  /** チャットの参照から開いたときのピン。そのピンを選んだ状態で出す */
  initialPinId?: string | null;
}

const CONFLICT_MESSAGE = 'もう一人が先に演出を保存しました。最新の内容を読み込んでください';
/** 保存前のピンの id。保存するときは送らない（サーバーが付ける） */
const NEW_PREFIX = 'new-';
const clamp = (v: number) => Math.min(1, Math.max(0, Math.round(v * 1000) / 1000));

export function StagePlanEditor({ caseId, plan, hallSize, tour, initialPinId = null }: Props) {
  const router = useRouter();
  const serverSig = JSON.stringify(plan);
  const [seenSig, setSeenSig] = useState(serverSig);
  const [pins, setPins] = useState<StagePin[]>(plan.pins);
  const [version, setVersion] = useState(plan.version);
  const linkedPinId = plan.pins.some((p) => p.id === initialPinId) ? initialPinId : null;
  const [selectedId, setSelectedId] = useState<string | null>(linkedPinId);
  const [newKind, setNewKind] = useState<StagePinKind>('flowers');
  const [placing, setPlacing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [seq, setSeq] = useState(0);

  // 保存や読み直しでサーバーの値が変わったときだけ下書きを作り直す
  if (serverSig !== seenSig) {
    setSeenSig(serverSig);
    setPins(plan.pins);
    setVersion(plan.version);
    setSelectedId(null);
    setPlacing(false);
    setConfirming(false);
    setError(null);
    setConflict(false);
  }

  const readOnly = plan.status === 'submitted' || plan.status === 'approved';
  const dirty = !readOnly && JSON.stringify(pins) !== JSON.stringify(plan.pins);
  const selected = pins.find((p) => p.id === selectedId) ?? null;

  const update = (id: string, change: (pin: StagePin) => StagePin) =>
    setPins((list) => list.map((p) => (p.id === id ? change(p) : p)));

  /** ピンを動かす。ルートは始点も一緒に動かす */
  const movePin = (pin: StagePin, x: number, y: number): StagePin => {
    const [cx, cy] = [clamp(x), clamp(y)];
    return {
      ...pin,
      x: cx,
      y: cy,
      path: pin.path ? [[cx, cy] as StagePoint, ...pin.path.slice(1)] : null,
    };
  };

  const addPin = () => {
    const id = `${NEW_PREFIX}${seq}`;
    setSeq((n) => n + 1);
    const start = freePinSpot(
      pins,
      newKind === 'route' ? [0.5, 0.92] : [0.5, 0.5],
      hallSize.widthM / hallSize.depthM,
    );
    const pin: StagePin = {
      id,
      kind: newKind,
      label: STAGE_PIN_KIND_LABEL[newKind],
      note: null,
      x: start[0],
      y: start[1],
      heightM: STAGE_PIN_DEFAULT_HEIGHT[newKind] ?? null,
      path:
        newKind === 'route' ? [start, [hallSize.takasagoX, clamp(hallSize.takasagoY + 0.1)]] : null,
    };
    setPins((list) => [...list, pin]);
    setSelectedId(id);
    setNote(null);
  };

  const changeKind = (pin: StagePin, kind: StagePinKind): StagePin => ({
    ...pin,
    kind,
    label: pin.label === STAGE_PIN_KIND_LABEL[pin.kind] ? STAGE_PIN_KIND_LABEL[kind] : pin.label,
    heightM: STAGE_PIN_DEFAULT_HEIGHT[kind] ?? null,
    path:
      kind === 'route'
        ? (pin.path ?? [
            [pin.x, pin.y],
            [hallSize.takasagoX, clamp(hallSize.takasagoY + 0.1)],
          ])
        : null,
  });

  /** ルートの最後の手前に、最後の2点の中ほどの点を足す */
  const addRoutePoint = (pin: StagePin) => {
    const path = pin.path!;
    const [a, b] = [path[path.length - 2], path[path.length - 1]];
    const mid: StagePoint = [clamp((a[0] + b[0]) / 2), clamp((a[1] + b[1]) / 2)];
    update(pin.id, (p) => ({ ...p, path: [...path.slice(0, -1), mid, b] }));
  };

  // ---------------------------------------------------------------- 会場図
  const routePointKey = (pinId: string, i: number) => `${pinId}:${i}`;
  const mapItems = useMemo(() => {
    const items = pins.map((p) => ({
      key: p.id,
      name: p.label,
      capacity: 0,
      shape: 'round' as const,
      scale: 0.45,
      x: p.x,
      y: p.y,
      mark: STAGE_PIN_MARK[p.kind],
      describe: `${STAGE_PIN_KIND_LABEL[p.kind]}「${p.label}」`,
      routePoint: false,
    }));
    // 選んだルートの途中・終点の点（始点はピン自身）
    if (selected?.path)
      selected.path.slice(1).forEach(([x, y], i) =>
        items.push({
          key: routePointKey(selected.id, i + 1),
          name: `${selected.label}の点${i + 2}`,
          capacity: 0,
          shape: 'round',
          scale: 0.32,
          x,
          y,
          mark: String(i + 2),
          describe: `${selected.label}の${i + 2}番目の点`,
          routePoint: true,
        }),
      );
    return items;
  }, [pins, selected]);

  const onMove = (key: string, x: number, y: number) => {
    const [id, index] = key.split(':');
    if (index === undefined) {
      update(id, (p) => movePin(p, x, y));
      return;
    }
    update(id, (p) => ({
      ...p,
      path: p.path!.map((pt, i) => (i === Number(index) ? [clamp(x), clamp(y)] : pt)),
    }));
  };

  // ---------------------------------------------------------------- 保存・提出
  const run = async (job: () => Promise<void>) => {
    setPending(true);
    setPlacing(false);
    setError(null);
    try {
      await job();
    } catch (cause) {
      if (cause instanceof ApiCallError && cause.status === 409) {
        setConflict(true);
        setError(CONFLICT_MESSAGE);
      } else {
        handleApiError(cause, router, { onSummary: setError });
      }
    } finally {
      setPending(false);
      setConfirming(false);
    }
  };

  const saveRequest = async (): Promise<number> => {
    const result = await api.put<{ version: number }>(`/api/cases/${caseId}/stage-plan`, {
      version,
      pins: pins.map(({ id, ...pin }) => (id.startsWith(NEW_PREFIX) ? pin : { id, ...pin })),
    });
    setVersion(result.version);
    return result.version;
  };

  const save = () =>
    run(async () => {
      await saveRequest();
      router.refresh();
    });

  const submit = () =>
    run(async () => {
      const current = dirty ? await saveRequest() : version;
      await api.post(`/api/cases/${caseId}/stage-plan/submit`, { version: current });
      router.refresh();
    });

  const blank = pins.find((p) => !p.label.trim());

  return (
    <div className="flex flex-col gap-3">
      <UnsavedLeaveGuard dirty={dirty} />
      <StatusBanner plan={plan} />
      <ErrorSummary message={error} />
      {conflict && (
        <button
          type="button"
          className="btn-secondary w-auto self-start px-5"
          onClick={() => window.location.reload()}
        >
          最新の内容を読み込む
        </button>
      )}

      <div className="flex flex-col gap-3 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start lg:gap-6">
        <div className="flex min-w-0 flex-col gap-3">
          {dirty && (
            <p role="status" className="text-label font-bold text-warning-text">
              保存していない変更があります
            </p>
          )}
          <HallMap
            hall={hallSize.hallShape}
            hallSize={hallSize}
            tables={mapItems}
            selectedKey={selectedId}
            editable={!readOnly && !pending}
            onSelect={(key) => {
              setSelectedId(key.split(':')[0]);
              setNote(null);
            }}
            onMove={onMove}
            tone={(t) => (t.routePoint ? 'accent' : undefined)}
            describe={(t) => `${t.describe}${readOnly ? '' : '。矢印キーで動かせます'}`}
            renderBody={(t) => (
              <span
                className={
                  t.routePoint ? 'text-[11px] font-bold leading-none' : 'text-[13px] font-bold'
                }
              >
                {t.mark}
              </span>
            )}
            underlay={<StageRoutes pins={pins} selectedId={selectedId} />}
          />
          {tour && (
            <section className="flex flex-col gap-2" aria-label="360度写真で見る">
              {placing && selected && (
                <div className="banner-info flex-wrap items-center">
                  <span>「{selected.label}」を置きたい床を写真の中で押してください。</span>
                  <button type="button" className="btn-ghost" onClick={() => setPlacing(false)}>
                    やめる
                  </button>
                </div>
              )}
              {note && (
                <p role="status" className="text-label text-text-secondary">
                  {note}
                </p>
              )}
              <StagePanorama
                tour={tour}
                pins={pins}
                selectedId={selectedId}
                focusId={linkedPinId}
                onSelect={(id) => {
                  setSelectedId(id);
                  setNote(null);
                }}
                onPlace={
                  placing && selected && !pending
                    ? (x, y) => {
                        update(selected.id, (p) => movePin(p, x, y));
                        setPlacing(false);
                        setNote(`「${selected.label}」を動かしました`);
                      }
                    : undefined
                }
                onMiss={() => setNote('床の上を押してください')}
              />
            </section>
          )}
        </div>

        {/* 保存・提出の通信中は編集させない（終わると下書きをサーバーの値で作り直すため） */}
        <fieldset disabled={pending} className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
          {!readOnly && (
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1">
                <span className="field-label">目印の種類</span>
                <select
                  className="field"
                  value={newKind}
                  onChange={(e) => setNewKind(e.target.value as StagePinKind)}
                >
                  {STAGE_PIN_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {STAGE_PIN_KIND_LABEL[k]}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="btn-secondary w-auto px-5"
                disabled={pins.length >= STAGE_PINS_MAX}
                onClick={addPin}
              >
                目印を追加
              </button>
            </div>
          )}

          {selected && (
            <PinPanel
              key={selected.id}
              pin={selected}
              readOnly={readOnly}
              canPlace={!!tour}
              placing={placing}
              onChange={(change) => update(selected.id, change)}
              onKind={(kind) => update(selected.id, (p) => changeKind(p, kind))}
              onAddPoint={() => addRoutePoint(selected)}
              onPlace={() => {
                setPlacing(true);
                setNote(null);
              }}
              onDelete={() => {
                setPins((list) => list.filter((p) => p.id !== selected.id));
                setSelectedId(null);
                setPlacing(false);
              }}
            />
          )}

          <section>
            <h2 className="section-head mb-2">置いた目印（{pins.length}）</h2>
            {pins.length === 0 ? (
              <p className="text-label text-text-secondary">
                {readOnly ? '目印はありません。' : '種類を選んで「目印を追加」を押してください。'}
              </p>
            ) : (
              <ul className="flex flex-col gap-1">
                {pins.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      aria-pressed={p.id === selectedId}
                      onClick={() => {
                        setSelectedId(p.id);
                        setNote(null);
                      }}
                      className={`flex min-h-[44px] w-full items-center gap-2 rounded-button border px-3 py-2 text-left text-body ${
                        p.id === selectedId
                          ? 'border-2 border-primary bg-field-filled-bg font-bold'
                          : 'border-border-mid bg-surface'
                      }`}
                    >
                      <span className="text-caption text-text-secondary">
                        {STAGE_PIN_KIND_LABEL[p.kind]}
                      </span>
                      <span className="min-w-0 flex-1 break-all">{p.label}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </fieldset>
      </div>

      {!readOnly && (
        <section className="flex flex-wrap items-center gap-2">
          {blank && <p className="w-full text-label text-danger">名前の無い目印があります</p>}
          <button
            type="button"
            className="btn-primary w-auto px-5"
            disabled={pending || !dirty || conflict || !!blank}
            onClick={save}
          >
            保存する
          </button>
          {confirming ? (
            <>
              <span className="text-body">
                プランナーの確認が終わるまで、演出は変更できなくなります。提出しますか？
              </span>
              <button type="button" className="btn-secondary" disabled={pending} onClick={submit}>
                提出する
              </button>
              <button type="button" className="btn-ghost" onClick={() => setConfirming(false)}>
                やめる
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn-secondary w-auto px-5"
              disabled={pending || pins.length === 0 || conflict || !!blank}
              onClick={() => setConfirming(true)}
            >
              提出する
            </button>
          )}
        </section>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ 選んだピン
function PinPanel({
  pin,
  readOnly,
  canPlace,
  placing,
  onChange,
  onKind,
  onAddPoint,
  onPlace,
  onDelete,
}: {
  pin: StagePin;
  readOnly: boolean;
  canPlace: boolean;
  placing: boolean;
  onChange: (change: (pin: StagePin) => StagePin) => void;
  onKind: (kind: StagePinKind) => void;
  onAddPoint: () => void;
  onPlace: () => void;
  onDelete: () => void;
}) {
  if (readOnly)
    return (
      <section className="card flex flex-col gap-1" aria-label="選んだ目印">
        <p className="text-caption text-text-secondary">{STAGE_PIN_KIND_LABEL[pin.kind]}</p>
        <p className="text-base font-bold break-all">{pin.label}</p>
        {pin.heightM !== null && <p className="text-label">高さ {pin.heightM}m</p>}
        {pin.note && <p className="whitespace-pre-wrap break-all text-label">{pin.note}</p>}
      </section>
    );
  const hasHeight = pin.kind in STAGE_PIN_DEFAULT_HEIGHT;
  return (
    <section className="card flex flex-col gap-2" aria-label="選んだ目印">
      <label className="flex flex-col gap-1">
        <span className="field-label">種類</span>
        <select
          className="field"
          value={pin.kind}
          onChange={(e) => onKind(e.target.value as StagePinKind)}
        >
          {STAGE_PIN_KINDS.map((k) => (
            <option key={k} value={k}>
              {STAGE_PIN_KIND_LABEL[k]}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="field-label">名前</span>
        <input
          className="field"
          value={pin.label}
          maxLength={STAGE_LABEL_MAX}
          onChange={(e) => onChange((p) => ({ ...p, label: e.target.value }))}
        />
      </label>
      {hasHeight && (
        <label className="flex flex-col gap-1">
          <span className="field-label">床からの高さ（m）</span>
          <input
            className="field"
            type="number"
            inputMode="decimal"
            min={0}
            max={STAGE_PIN_HEIGHT_MAX}
            step={0.1}
            value={pin.heightM ?? 0}
            onChange={(e) =>
              onChange((p) => ({
                ...p,
                heightM: Math.min(STAGE_PIN_HEIGHT_MAX, Math.max(0, Number(e.target.value) || 0)),
              }))
            }
          />
        </label>
      )}
      <label className="flex flex-col gap-1">
        <span className="field-label">メモ</span>
        <textarea
          className="field"
          rows={3}
          maxLength={STAGE_NOTE_MAX}
          value={pin.note ?? ''}
          onChange={(e) => onChange((p) => ({ ...p, note: e.target.value || null }))}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        {pin.path && (
          <>
            <button
              type="button"
              className="btn-ghost"
              disabled={pin.path.length >= STAGE_ROUTE_POINTS_MAX}
              onClick={onAddPoint}
            >
              曲がり角を足す
            </button>
            <button
              type="button"
              className="btn-ghost"
              disabled={pin.path.length <= 2}
              onClick={() =>
                onChange((p) => ({ ...p, path: [...p.path!.slice(0, -2), p.path!.at(-1)!] }))
              }
            >
              曲がり角を減らす
            </button>
          </>
        )}
        {canPlace && (
          <button type="button" className="btn-ghost" disabled={placing} onClick={onPlace}>
            写真で位置を決める
          </button>
        )}
        <button type="button" className="btn-ghost text-danger" onClick={onDelete}>
          この目印を消す
        </button>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ 状態の表示
function StatusBanner({ plan }: { plan: StagePlan }) {
  if (plan.status === 'submitted')
    return (
      <p role="status" className="banner-info">
        提出しました。プランナーが確認しています。確認が終わるまで演出は変更できません。
      </p>
    );
  if (plan.status === 'approved')
    return (
      <div role="status" className="banner-info flex-col">
        <p>演出が確定しました。</p>
        {plan.feedback && (
          <p className="whitespace-pre-wrap break-all">プランナーから: {plan.feedback}</p>
        )}
      </div>
    );
  if (plan.status === 'returned')
    return (
      <div role="status" className="banner-info flex-col">
        <p className="font-bold">プランナーからのご連絡</p>
        {plan.feedback && <p className="whitespace-pre-wrap break-all">{plan.feedback}</p>}
        <p>直したら、もう一度提出してください。</p>
      </div>
    );
  return null;
}
