'use client';

/**
 * 卓の配置パターン（#180）。プランナーが会場図の上に卓を並べ、座れる人の条件を付けて、新郎新婦へ送る。
 *
 * 席次プロトタイプの「プランナー → ③ 卓の配置パターン」を移したもの。
 *   - 選んだパターンはブラウザー側の下書きで編集し、「保存する」で卓の全件をまとめて送る
 *   - 変更はAPIで保存したあと router.refresh() でサーバーの値を読み直す
 */
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { HallMap } from '@/components/seating/HallMap';
import { ErrorSummary } from '@/components/ui/ErrorSummary';
import { UnsavedLeaveGuard } from '@/components/ui/UnsavedLeaveGuard';
import { api, handleApiError } from '@/lib/api/client';
import type { SeatingChartStatus, SeatingLayout } from '@/lib/d1/seating';
import {
  HALL_SHAPES,
  HALL_SHAPE_LABEL,
  HALL_SHAPE_NOTE,
  LAYOUTS_PER_CASE_MAX,
  LAYOUT_NAME_MAX,
  LAYOUT_TEMPLATES,
  TABLES_PER_LAYOUT_MAX,
  TABLE_CAPACITY_MAX,
  TABLE_CAPACITY_MIN,
  TABLE_NAME_MAX,
  TABLE_SCALE_DEFAULT,
  TABLE_SCALE_MAX,
  TABLE_SCALE_MIN,
  TABLE_SCALE_STEP,
  TABLE_SHAPES,
  TABLE_SHAPE_LABEL,
  applyRules,
  buildGrid,
  findTemplate,
  totalSeats,
  type HallShape,
  type HallSize,
  type RuleNeeds,
  type SeatingTable,
  type TableShape,
} from '@/lib/seating/layout';

export interface SeatingTagOption {
  /** タグのキー（side:・relationship:・tag: など） */
  key: string;
  label: string;
}

interface Props {
  caseId: string;
  layouts: SeatingLayout[];
  /** 席次のルールに渡す、新郎新婦側・区分ごとの出席人数 */
  needs: RuleNeeds;
  /** この案件の出席人数（本人＋同伴者） */
  attendingPeople: number;
  /** 座れる人に選べるタグ（relationship: と自由タグ tag:） */
  tagOptions: SeatingTagOption[];
  /** アーカイブ済みの案件では false（閲覧のみ） */
  editable: boolean;
  /** 案件の会場の実寸（#412）。新しい配置の形の初期値と会場図の縦横比に使う。未設定なら null */
  hallSize: HallSize | null;
}

// 会場図の中で卓を動かせる範囲（高砂・壁にかからないように）
const X_RANGE = [0.1, 0.9] as const;
const Y_RANGE = [0.24, 0.84] as const;

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const clamp = (n: number, [min, max]: readonly [number, number]) =>
  round3(Math.min(max, Math.max(min, n)));

/** 席数と出席人数の比較（作る前・編集中の両方で使う） */
function seatSummary(tables: Pick<SeatingTable, 'capacity'>[], attending: number): string {
  const seats = totalSeats(tables);
  const gap =
    seats < attending ? `席が${attending - seats}足りません` : `余り${seats - attending}席`;
  return `${tables.length}卓・${seats}席（この案件の出席 ${attending}名。${gap}）`;
}

/** API を呼び、成功したらサーバーの値を読み直す。失敗はフォーム上部に出す。 */
function useMutation() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mutate = async <T,>(call: () => Promise<T>): Promise<T | undefined> => {
    setPending(true);
    setError(null);
    try {
      const result = await call();
      router.refresh();
      return result;
    } catch (cause) {
      handleApiError(cause, router, { onSummary: setError });
      return undefined;
    } finally {
      setPending(false);
    }
  };
  return { pending, error, setError, mutate };
}

export function SeatingLayoutEditor({
  caseId,
  layouts,
  needs,
  attendingPeople,
  tagOptions,
  editable,
  hallSize,
}: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const current = selectedId
    ? layouts.find((l) => l.id === selectedId)
    : creating
      ? undefined
      : layouts[0];

  const guard = (go: () => void) => {
    if (dirty) {
      setNotice('保存していない変更があります。先に「保存する」か「変更を破棄」を押してください。');
      return;
    }
    setNotice(null);
    go();
  };

  return (
    <div className="flex flex-col gap-3">
      <UnsavedLeaveGuard dirty={dirty} />
      {layouts.length === 0 && !creating && (
        <p className="text-body text-text-muted">
          まだ配置パターンはありません。
          {editable && '「配置を作る」から、会場に合わせた卓の並びを作れます。'}
        </p>
      )}

      {(layouts.length > 0 || editable) && (
        <div className="flex flex-wrap items-center gap-2">
          {layouts.map((layout) => {
            const on = !creating && current?.id === layout.id;
            return (
              <button
                key={layout.id}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  guard(() => {
                    setCreating(false);
                    setSelectedId(layout.id);
                  })
                }
                className={`flex min-h-[44px] items-center gap-2 rounded-button border px-3 py-2 text-body ${
                  on
                    ? 'border-primary bg-primary font-bold text-white'
                    : 'border-border-mid bg-surface text-text-primary'
                }`}
              >
                {layout.name}
                {layout.offeredAt && (
                  <span className="badge badge-success !px-2 !py-0">送付済み</span>
                )}
              </button>
            );
          })}
          {editable && (
            <button
              type="button"
              className="btn-ghost"
              aria-pressed={creating}
              disabled={layouts.length >= LAYOUTS_PER_CASE_MAX}
              onClick={() =>
                guard(() => {
                  setCreating(true);
                  setSelectedId(null);
                })
              }
            >
              配置を作る
            </button>
          )}
        </div>
      )}
      {editable && layouts.length >= LAYOUTS_PER_CASE_MAX && (
        <p className="text-label text-text-muted">
          配置パターンは{LAYOUTS_PER_CASE_MAX}個まで作れます。不要なものを削除してください。
        </p>
      )}
      {notice && (
        <p role="status" className="text-label text-warning-text">
          {notice}
        </p>
      )}

      {creating && editable && (
        <LayoutCreator
          caseId={caseId}
          needs={needs}
          attendingPeople={attendingPeople}
          initialHall={hallSize?.hallShape ?? 'wide'}
          onCancel={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            setSelectedId(id);
          }}
        />
      )}

      {!creating && selectedId && !current && (
        <p role="status" className="text-body text-text-muted">
          読み込んでいます…
        </p>
      )}

      {!creating && current && (
        <LayoutPanel
          key={current.id}
          caseId={caseId}
          layout={current}
          needs={needs}
          attendingPeople={attendingPeople}
          tagOptions={tagOptions}
          editable={editable}
          hallSize={hallSize}
          onDirtyChange={setDirty}
          onDeleted={() => {
            setSelectedId(null);
            setNotice(null);
          }}
        />
      )}
    </div>
  );
}

// ------------------------------------------------------------------ 配置を作る
function LayoutCreator({
  caseId,
  needs,
  attendingPeople,
  initialHall,
  onCancel,
  onCreated,
}: {
  caseId: string;
  needs: RuleNeeds;
  attendingPeople: number;
  initialHall: HallShape;
  onCancel: () => void;
  onCreated: (id: string) => void;
}) {
  const { pending, error, mutate } = useMutation();
  const [hall, setHall] = useState<HallShape>(initialHall);
  const [mode, setMode] = useState<'template' | 'grid'>('template');
  const [templateKey, setTemplateKey] = useState(LAYOUT_TEMPLATES[initialHall][0].key);
  const [shape, setShape] = useState<TableShape>('round');
  const [cols, setCols] = useState(4);
  const [rows, setRows] = useState(2);
  const [capacity, setCapacity] = useState(8);
  const [name, setName] = useState<string | null>(null);
  const [useRules, setUseRules] = useState(true);

  const template = findTemplate(hall, templateKey) ?? LAYOUT_TEMPLATES[hall][0];
  const tooMany = mode === 'grid' && cols * rows > TABLES_PER_LAYOUT_MAX;
  const baseTables = useMemo(
    () =>
      mode === 'template'
        ? template.make()
        : tooMany
          ? []
          : buildGrid(hall, shape, cols, rows, capacity),
    [mode, template, tooMany, hall, shape, cols, rows, capacity],
  );
  const defaultName = mode === 'template' ? template.name : '新しい配置';
  const shownName = name ?? defaultName;

  const create = async () => {
    const tables = useRules ? applyRules(baseTables, needs) : baseTables;
    const result = await mutate(() =>
      api.post<{ id: string }>(`/api/cases/${caseId}/seating-layouts`, {
        name: shownName,
        hallShape: hall,
        tables,
      }),
    );
    if (result?.id) onCreated(result.id);
  };

  return (
    <div className="card flex flex-col gap-3">
      <ErrorSummary message={error} />
      <h3 className="text-body font-bold text-text-primary">配置を作る</h3>

      <fieldset>
        <legend className="field-label">会場の形</legend>
        <div className="flex flex-wrap gap-4">
          {HALL_SHAPES.map((value) => (
            <label key={value} className="check-row">
              <input
                type="radio"
                name="hall-shape"
                className="h-4 w-4 accent-primary"
                checked={hall === value}
                onChange={() => {
                  setHall(value);
                  setTemplateKey(LAYOUT_TEMPLATES[value][0].key);
                }}
              />
              {HALL_SHAPE_LABEL[value]}
              <span className="text-caption text-text-muted">（{HALL_SHAPE_NOTE[value]}）</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="field-label">作り方</legend>
        <div className="flex flex-wrap gap-4">
          <label className="check-row">
            <input
              type="radio"
              name="layout-mode"
              className="h-4 w-4 accent-primary"
              checked={mode === 'template'}
              onChange={() => setMode('template')}
            />
            テンプレートから
          </label>
          <label className="check-row">
            <input
              type="radio"
              name="layout-mode"
              className="h-4 w-4 accent-primary"
              checked={mode === 'grid'}
              onChange={() => setMode('grid')}
            />
            卓の数を指定して並べる
          </label>
        </div>
      </fieldset>

      {mode === 'template' ? (
        <div>
          <label className="field-label" htmlFor="seating-template">
            テンプレート
          </label>
          <select
            id="seating-template"
            className="field"
            value={template.key}
            onChange={(e) => setTemplateKey(e.target.value)}
          >
            {LAYOUT_TEMPLATES[hall].map((t) => (
              <option key={t.key} value={t.key}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div>
            <label className="field-label" htmlFor="grid-shape">
              卓の形
            </label>
            <select
              id="grid-shape"
              className="field"
              value={shape}
              onChange={(e) => setShape(e.target.value as TableShape)}
            >
              {TABLE_SHAPES.map((value) => (
                <option key={value} value={value}>
                  {TABLE_SHAPE_LABEL[value]}
                </option>
              ))}
            </select>
          </div>
          <NumberSelect id="grid-cols" label="列" min={1} max={6} value={cols} onChange={setCols} />
          <NumberSelect id="grid-rows" label="段" min={1} max={6} value={rows} onChange={setRows} />
          <NumberSelect
            id="grid-capacity"
            label="1卓の定員"
            min={TABLE_CAPACITY_MIN}
            max={TABLE_CAPACITY_MAX}
            value={capacity}
            onChange={setCapacity}
          />
        </div>
      )}

      <div>
        <label className="field-label" htmlFor="seating-layout-name">
          配置の名前
        </label>
        <input
          id="seating-layout-name"
          className="field"
          maxLength={LAYOUT_NAME_MAX}
          value={shownName}
          onChange={(e) => setName(e.target.value)}
        />
      </div>

      <label className="check-row">
        <input
          type="checkbox"
          className="h-4 w-4 accent-primary"
          checked={useRules}
          onChange={(e) => setUseRules(e.target.checked)}
        />
        出席人数に合わせて、卓の名前と座れる人（新郎側・新婦側、ご関係）を自動で決める
      </label>

      {tooMany ? (
        <p role="alert" className="text-label text-danger">
          卓は{TABLES_PER_LAYOUT_MAX}卓までです。列と段を減らしてください。
        </p>
      ) : (
        <p role="status" className="text-body text-text-secondary">
          {seatSummary(baseTables, attendingPeople)}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-primary w-auto px-5"
          disabled={pending || tooMany || !shownName.trim()}
          onClick={create}
        >
          この内容で作る
        </button>
        <button type="button" className="btn-ghost" disabled={pending} onClick={onCancel}>
          やめる
        </button>
      </div>
    </div>
  );
}

function NumberSelect({
  id,
  label,
  min,
  max,
  value,
  onChange,
}: {
  id: string;
  label: string;
  min: number;
  max: number;
  value: number;
  onChange: (n: number) => void;
}) {
  return (
    <div>
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        className="field"
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      >
        {Array.from({ length: max - min + 1 }, (_, i) => min + i).map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    </div>
  );
}

// ------------------------------------------------------------ 選んだ配置の編集
interface DraftTable extends SeatingTable {
  /** 画面内で卓を見分けるキー。保存済みの卓は ID、新しい卓は連番 */
  key: string;
}
interface Draft {
  name: string;
  tables: DraftTable[];
}

let keySeq = 0;
const newKey = () => `new-${++keySeq}`;

const toDraft = (layout: SeatingLayout): Draft => ({
  name: layout.name,
  tables: layout.tables.map((t) => ({ ...t, allowedTags: [...t.allowedTags], key: t.id })),
});

const toPayloadTables = (tables: DraftTable[]): SeatingTable[] =>
  tables.map((t) => ({
    id: t.id,
    name: t.name.trim(),
    capacity: t.capacity,
    shape: t.shape,
    scale: t.scale,
    x: t.x,
    y: t.y,
    allowedTags: t.allowedTags,
  }));

const USAGE_LABEL: Record<SeatingChartStatus, string> = {
  draft: '作成中',
  returned: '作成中（修正のお願い済み）',
  submitted: '提出済み',
  approved: '確定済み',
};

const snapshot = (d: Draft) =>
  JSON.stringify({ name: d.name.trim(), tables: toPayloadTables(d.tables) });

const SIDE_KEYS = { groom: 'side:groom', bride: 'side:bride' } as const;
type SideChoice = 'any' | 'groom' | 'bride';
const SIDE_CHOICES: { value: SideChoice; label: string }[] = [
  { value: 'any', label: 'どちらでも' },
  { value: 'groom', label: '新郎側だけ' },
  { value: 'bride', label: '新婦側だけ' },
];
const sideOf = (tags: string[]): SideChoice =>
  tags.includes(SIDE_KEYS.groom) ? 'groom' : tags.includes(SIDE_KEYS.bride) ? 'bride' : 'any';

/** 空いている位置と名前を探して、新しい卓を作る */
function makeNewTable(tables: DraftTable[]): DraftTable {
  const free = (x: number, y: number) =>
    tables.every((t) => Math.abs(t.x - x) >= 0.1 || Math.abs(t.y - y) >= 0.12);
  let pos: { x: number; y: number } | null = null;
  for (let y = 0.3; y <= 0.84 && !pos; y += 0.12) {
    for (let x = 0.15; x <= 0.85 && !pos; x += 0.14) {
      if (free(x, y)) pos = { x: round3(x), y: round3(y) };
    }
  }
  const names = new Set(tables.map((t) => t.name));
  let name = '追加の卓';
  for (let n = 2; names.has(name); n++) name = `追加の卓${n}`;
  return {
    key: newKey(),
    name,
    capacity: 8,
    shape: 'round',
    scale: TABLE_SCALE_DEFAULT,
    x: pos?.x ?? 0.5,
    y: pos?.y ?? 0.5,
    allowedTags: [],
  };
}

function LayoutPanel({
  caseId,
  layout,
  needs,
  attendingPeople,
  tagOptions,
  editable: editableByCase,
  hallSize,
  onDirtyChange,
  onDeleted,
}: {
  caseId: string;
  layout: SeatingLayout;
  needs: RuleNeeds;
  attendingPeople: number;
  tagOptions: SeatingTagOption[];
  editable: boolean;
  hallSize: HallSize | null;
  onDirtyChange: (dirty: boolean) => void;
  onDeleted: () => void;
}) {
  const { pending, error, setError, mutate } = useMutation();
  const [draft, setDraft] = useState<Draft>(() => toDraft(layout));
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<'rules' | 'delete' | 'retract' | 'table' | null>(
    null,
  );

  const usage = layout.usage;
  // 提出済み・確定済みの席次が使っている配置は、差し戻されるまで変えられない
  const locked = usage?.status === 'submitted' || usage?.status === 'approved';
  const editable = editableByCase && !locked;
  const placed = usage?.placed ?? 0;
  const unplaceNote = placed > 0 ? `席に配置済みの${placed}名が未配置に戻ります。` : '';

  // 保存や読み直しでサーバーの値が変わったときだけ下書きを作り直す（他の操作の refresh では消さない）
  const layoutSig = JSON.stringify({ ...layout, usage: null });
  const [seenSig, setSeenSig] = useState(layoutSig);
  if (layoutSig !== seenSig) {
    setSeenSig(layoutSig);
    setDraft(toDraft(layout));
    setSelectedKey(null);
    setConfirming(null);
  }

  const dirty = editable && snapshot(draft) !== snapshot(toDraft(layout));
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  const selected = draft.tables.find((t) => t.key === selectedKey) ?? null;
  const patchTable = useCallback(
    (key: string, patch: Partial<SeatingTable>) =>
      setDraft((d) => ({
        ...d,
        tables: d.tables.map((t) => (t.key === key ? { ...t, ...patch } : t)),
      })),
    [],
  );

  const base = `/api/cases/${caseId}/seating-layouts/${layout.id}`;
  const nameOk =
    draft.name.trim().length > 0 && draft.tables.every((t) => t.name.trim().length > 0);

  // 成功したら、何が起きたかを短く知らせる（保存した・送った）。次の操作や未保存の変更で消す
  const [done, setDone] = useState<string | null>(null);
  const run = async <T,>(message: string, call: () => Promise<T>) => {
    setDone(null);
    // 保存・送付は本文のない応答（204）で返るので、成功は呼び出しが投げなかったことで判断する
    let succeeded = false;
    const result = await mutate(async () => {
      const value = await call();
      succeeded = true;
      return value;
    });
    if (succeeded) setDone(message);
    return result;
  };
  // 知らせはボタンの下に出る。PCでボタンが画面の下端にあると見えないので、出たら見える位置へ寄せる
  const doneRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (done) doneRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [done]);

  const save = () =>
    run('保存しました', () =>
      api.put(base, {
        name: draft.name.trim(),
        hallShape: layout.hallShape,
        tables: toPayloadTables(draft.tables),
      }),
    );

  const offered = layout.offeredAt !== null;

  return (
    <div className="flex flex-col gap-3">
      <ErrorSummary message={error} />
      <div className="flex flex-wrap items-center gap-2">
        <span className="badge badge-neutral">{HALL_SHAPE_LABEL[layout.hallShape]}</span>
        {offered && <span className="badge badge-success">送付済み</span>}
        {usage && (
          <span className={`badge ${locked ? 'badge-warning' : 'badge-neutral'}`}>
            席次: {USAGE_LABEL[usage.status]}（配置済み{usage.placed}名）
          </span>
        )}
        {dirty && (
          <span role="status" className="text-caption font-bold text-warning-text">
            保存していない変更があります
          </span>
        )}
      </div>

      {editable && (
        <div>
          <label className="field-label" htmlFor="seating-draft-name">
            配置の名前
          </label>
          <input
            id="seating-draft-name"
            className="field"
            maxLength={LAYOUT_NAME_MAX}
            value={draft.name}
            onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
          />
        </div>
      )}

      {locked && (
        <p role="status" className="text-label text-warning-text">
          この配置は提出済み・確定済みの席次が使っているため、差し戻されるまで変更・削除・送付の取り下げはできません。
        </p>
      )}

      <HallMap
        hall={layout.hallShape}
        hallSize={hallSize}
        tables={draft.tables}
        selectedKey={selectedKey}
        editable={editable}
        onSelect={setSelectedKey}
        onMove={(key, x, y) => patchTable(key, { x: clamp(x, X_RANGE), y: clamp(y, Y_RANGE) })}
      />
      {editable && (
        <p className="text-label text-text-muted">
          卓を押して選ぶと、下で名前や座れる人を変えられます。指やマウスで動かすこともできます（PCでは矢印キーでも動かせます）。
        </p>
      )}

      <p role="status" className="text-body text-text-secondary">
        {seatSummary(draft.tables, attendingPeople)}
      </p>

      {editable && selected && (
        <TableForm
          table={selected}
          tagOptions={tagOptions}
          canDelete={draft.tables.length > 1}
          onChange={(patch) => patchTable(selected.key, patch)}
          onDelete={() => {
            if (usage?.placedByTable[selected.key]) {
              setConfirming('table');
              return;
            }
            setDraft((d) => ({ ...d, tables: d.tables.filter((t) => t.key !== selected.key) }));
            setSelectedKey(null);
          }}
        />
      )}
      {editable && selected && confirming === 'table' && (
        <div role="group" aria-label="卓の削除の確認" className="flex flex-wrap items-center gap-2">
          <span className="text-body">
            「{selected.name}」を削除しますか？席に配置済みの{usage?.placedByTable[selected.key]}
            名が未配置に戻ります（保存したときに反映されます）。
          </span>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => {
              setDraft((d) => ({ ...d, tables: d.tables.filter((t) => t.key !== selected.key) }));
              setSelectedKey(null);
              setConfirming(null);
            }}
          >
            削除する
          </button>
          <button type="button" className="btn-ghost" onClick={() => setConfirming(null)}>
            やめる
          </button>
        </div>
      )}

      {editable && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-ghost"
              disabled={pending || draft.tables.length >= TABLES_PER_LAYOUT_MAX}
              onClick={() => {
                const table = makeNewTable(draft.tables);
                setDraft((d) => ({ ...d, tables: [...d.tables, table] }));
                setSelectedKey(table.key);
              }}
            >
              卓を追加（{draft.tables.length}/{TABLES_PER_LAYOUT_MAX}）
            </button>
            <button
              type="button"
              className="btn-primary w-auto px-5"
              disabled={pending || !dirty || !nameOk}
              onClick={save}
            >
              保存する
            </button>
            <button
              type="button"
              className="btn-ghost"
              disabled={pending || !dirty}
              onClick={() => {
                setDraft(toDraft(layout));
                setSelectedKey(null);
                setError(null);
              }}
            >
              変更を破棄
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {confirming === 'rules' ? (
              <>
                <span className="text-body">
                  出席人数に合わせて、すべての卓の名前と座れる人を決め直します。卓の位置・形・定員は変わりません。よろしいですか？
                </span>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => {
                    setDraft((d) => ({
                      ...d,
                      tables: applyRules(d.tables, needs) as DraftTable[],
                    }));
                    setConfirming(null);
                  }}
                >
                  決め直す
                </button>
                <button type="button" className="btn-ghost" onClick={() => setConfirming(null)}>
                  やめる
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn-ghost"
                disabled={pending}
                onClick={() => setConfirming('rules')}
              >
                出席人数に合わせて、卓の名前と座れる人を決め直す
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {confirming === 'retract' ? (
              <>
                <span className="text-body">新郎新婦への送付を取り下げますか？{unplaceNote}</span>
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={pending}
                  onClick={async () => {
                    await run('新郎新婦への送付を取り下げました', () =>
                      api.patch(base, { offered: false }),
                    );
                    setConfirming(null);
                  }}
                >
                  取り下げる
                </button>
                <button type="button" className="btn-ghost" onClick={() => setConfirming(null)}>
                  やめる
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn-ghost"
                disabled={pending || dirty}
                onClick={() =>
                  offered && placed > 0
                    ? setConfirming('retract')
                    : run(offered ? '送付を取り下げました' : '新郎新婦に送りました', () =>
                        api.patch(base, { offered: !offered }),
                      )
                }
              >
                {offered ? '送るのをやめる' : 'この配置を新郎新婦に送る'}
              </button>
            )}
            {dirty && (
              <span className="text-caption text-text-muted">
                先に「保存する」を押してください。
              </span>
            )}
          </div>

          {/* ボタンのすぐ下に出す。読み上げられるよう、枠は常に置き、中身だけを出し入れする */}
          <div role="status" ref={doneRef}>
            {done && !dirty && !error && <p className="banner-info">{done}</p>}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {confirming === 'delete' ? (
              <>
                <span className="text-body">
                  「{layout.name}」を削除しますか？{offered && '新郎新婦からも見えなくなります。'}
                  {unplaceNote}
                </span>
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={pending}
                  onClick={async () => {
                    const result = await mutate(() => api.del(base));
                    if (result !== undefined) onDeleted();
                    setConfirming(null);
                  }}
                >
                  削除する
                </button>
                <button type="button" className="btn-ghost" onClick={() => setConfirming(null)}>
                  やめる
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn-ghost"
                disabled={pending}
                onClick={() => setConfirming('delete')}
              >
                この配置を削除
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ 卓の編集欄
function TableForm({
  table,
  tagOptions,
  canDelete,
  onChange,
  onDelete,
}: {
  table: DraftTable;
  tagOptions: SeatingTagOption[];
  canDelete: boolean;
  onChange: (patch: Partial<SeatingTable>) => void;
  onDelete: () => void;
}) {
  const relationships = tagOptions.filter((o) => o.key.startsWith('relationship:'));
  const customs = tagOptions.filter((o) => o.key.startsWith('tag:'));
  const side = sideOf(table.allowedTags);

  // 画面で扱う種類のキーだけを増減し、それ以外（年齢区分・アレルギーなど）は残す
  const setSide = (choice: SideChoice) => {
    const rest = table.allowedTags.filter((k) => k !== SIDE_KEYS.groom && k !== SIDE_KEYS.bride);
    onChange({ allowedTags: choice === 'any' ? rest : [SIDE_KEYS[choice], ...rest] });
  };
  const toggle = (key: string, on: boolean) =>
    onChange({
      allowedTags: on
        ? [...table.allowedTags.filter((k) => k !== key), key]
        : table.allowedTags.filter((k) => k !== key),
    });

  const checkboxes = (options: SeatingTagOption[]) =>
    options.map((o) => (
      <label key={o.key} className="check-row">
        <input
          type="checkbox"
          className="h-4 w-4 accent-primary"
          checked={table.allowedTags.includes(o.key)}
          onChange={(e) => toggle(o.key, e.target.checked)}
        />
        {o.label}
      </label>
    ));

  return (
    <div className="rounded-card border border-border-mid p-3">
      <h3 className="mb-2 text-body font-bold text-text-primary">卓の設定：{table.name}</h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label className="field-label" htmlFor="table-name">
            卓の名前
          </label>
          <input
            id="table-name"
            className="field"
            maxLength={TABLE_NAME_MAX}
            value={table.name}
            onChange={(e) => onChange({ name: e.target.value })}
          />
        </div>
        <NumberSelect
          id="table-capacity"
          label="定員"
          min={TABLE_CAPACITY_MIN}
          max={TABLE_CAPACITY_MAX}
          value={table.capacity}
          onChange={(capacity) => onChange({ capacity })}
        />
        <div>
          <label className="field-label" htmlFor="table-shape">
            卓の形
          </label>
          <select
            id="table-shape"
            className="field"
            value={table.shape}
            onChange={(e) => onChange({ shape: e.target.value as TableShape })}
          >
            {TABLE_SHAPES.map((value) => (
              <option key={value} value={value}>
                {TABLE_SHAPE_LABEL[value]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="mt-3">
        <label className="field-label" htmlFor="table-scale">
          卓の大きさ（会場図での表示）：{Math.round(table.scale * 100)}%
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <input
            id="table-scale"
            type="range"
            className="w-full max-w-xs accent-primary"
            min={TABLE_SCALE_MIN}
            max={TABLE_SCALE_MAX}
            step={TABLE_SCALE_STEP}
            value={table.scale}
            aria-valuetext={`${Math.round(table.scale * 100)}%`}
            onChange={(e) => onChange({ scale: Math.round(Number(e.target.value) * 100) / 100 })}
          />
          <button
            type="button"
            className="btn-ghost"
            disabled={table.scale === TABLE_SCALE_DEFAULT}
            onClick={() => onChange({ scale: TABLE_SCALE_DEFAULT })}
          >
            標準に戻す
          </button>
        </div>
      </div>

      <fieldset className="mt-3">
        <legend className="field-label">座れる人：新郎新婦側</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {SIDE_CHOICES.map((c) => (
            <label key={c.value} className="check-row">
              <input
                type="radio"
                name="table-side"
                className="h-4 w-4 accent-primary"
                checked={side === c.value}
                onChange={() => setSide(c.value)}
              />
              {c.label}
            </label>
          ))}
        </div>
      </fieldset>

      {relationships.length > 0 && (
        <fieldset className="mt-3">
          <legend className="field-label">座れる人：ご関係（選ばなければどなたでも）</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">{checkboxes(relationships)}</div>
        </fieldset>
      )}

      {customs.length > 0 && (
        <fieldset className="mt-3">
          <legend className="field-label">座れる人：自由タグ</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">{checkboxes(customs)}</div>
        </fieldset>
      )}

      <div className="mt-3">
        <button type="button" className="btn-ghost" disabled={!canDelete} onClick={onDelete}>
          卓を削除
        </button>
        {!canDelete && (
          <span className="ml-2 text-caption text-text-muted">最後の1卓は削除できません。</span>
        )}
      </div>
    </div>
  );
}
