/**
 * リスト入力シートの入力欄（M03 のテキスト形式のやることに options.listSheet があるとき）。
 *
 * CSVファイルを外部で作らず、アプリ内でカードを追加・編集して一覧を提出する。
 * 値の持ち方・保存書式は @/lib/list-sheet。ここは入力と表示だけ。
 */
'use client';

import {
  emptyListRow,
  isFilledListRow,
  LIST_SHEET_LIMITS,
  type ListSheetConfig,
  type ListSheetRow,
} from '@/lib/list-sheet';

interface Props {
  config: ListSheetConfig;
  value: ListSheetRow[];
  onChange: (next: ListSheetRow[]) => void;
  /** 書式を読み戻せなかった以前の回答（リスト導入前の自由記述など）。参考として見せる */
  legacyText: string | null;
  invalid: boolean;
  errorId: string;
}

export function ListSheetField({ config, value, onChange, legacyText, invalid, errorId }: Props) {
  const rows = value.length > 0 ? value : [emptyListRow(config)];
  const filledCount = rows.filter((row) => isFilledListRow(row, config)).length;
  const canAdd = rows.length < config.maxRows;

  function updateCell(rowIndex: number, columnName: string, nextValue: string) {
    onChange(
      rows.map((row, index) => (index === rowIndex ? { ...row, [columnName]: nextValue } : row)),
    );
  }

  function addRow() {
    if (!canAdd) return;
    onChange([...rows, emptyListRow(config)]);
  }

  function removeRow(rowIndex: number) {
    if (rows.length <= 1) {
      onChange([emptyListRow(config)]);
      return;
    }
    onChange(rows.filter((_, index) => index !== rowIndex));
  }

  return (
    <div
      id="answer-text"
      tabIndex={-1}
      className="flex flex-col gap-3 focus:outline-none"
      {...(invalid ? { 'aria-describedby': errorId } : {})}
    >
      {legacyText && (
        <details className="card text-body text-text-secondary">
          <summary className="min-h-11 cursor-pointer py-3">以前のご回答を見る</summary>
          <p className="mt-2 whitespace-pre-wrap">{legacyText}</p>
        </details>
      )}

      <div className="flex items-baseline justify-between gap-2">
        <h2 className="field-label mb-0">{config.itemLabel}の一覧</h2>
        <span className="text-label text-text-muted" aria-live="polite">
          入力済み {filledCount}件（最大 {config.maxRows}件）
        </span>
      </div>

      <ol className="flex flex-col gap-3">
        {rows.map((row, rowIndex) => {
          const canClearOnly = rows.length === 1 && isFilledListRow(row, config);
          return (
            <li key={rowIndex} className="card flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-bold text-text-primary">
                  {config.itemLabel} {rowIndex + 1}
                </h3>
                {(rows.length > 1 || canClearOnly) && (
                  <button
                    type="button"
                    className="btn-ghost min-h-[36px] px-3 py-1 text-label"
                    aria-label={`${config.itemLabel} ${rowIndex + 1}を${rows.length > 1 ? '削除' : 'クリア'}`}
                    onClick={() => removeRow(rowIndex)}
                  >
                    {rows.length > 1 ? '削除' : 'クリア'}
                  </button>
                )}
              </div>

              {config.columns.map((col, colIndex) => {
                const inputId = `list-row-${rowIndex}-col-${colIndex}`;
                return (
                  <div key={col.name}>
                    <label className="field-label" htmlFor={inputId}>
                      {col.name}
                      {col.required ? '（必須）' : '（任意）'}
                    </label>
                    <input
                      id={inputId}
                      type="text"
                      className="field"
                      maxLength={LIST_SHEET_LIMITS.cellValue}
                      placeholder={col.placeholder ?? undefined}
                      required={col.required}
                      value={row[col.name] ?? ''}
                      onChange={(event) => updateCell(rowIndex, col.name, event.target.value)}
                    />
                  </div>
                );
              })}
            </li>
          );
        })}
      </ol>

      {canAdd && (
        <button type="button" className="btn-secondary" onClick={addRow}>
          ＋ {config.itemLabel}を追加
        </button>
      )}
    </div>
  );
}
