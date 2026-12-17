/**
 * リスト入力シート（options.listSheet）。
 *
 * CSVファイルを外部で作ってアップロードする代わりに、アプリ内でカード・行を追加しながら
 * 一覧データを提出するための仕組み（例: 持ち込みアイテム一覧、親族紹介リスト、カメラマンへの撮影希望など）。
 *
 * BGMシートと同じく submission_format='text' のまま options.listSheet に列定義を持たせ、
 * 回答は人が読める次の書式で text_value に保存する（暗号化・AI補助・印刷シートとそのまま連携できる）。
 *
 *   【1】
 *   品目：ウェルカムボード
 *   数量：1
 *   備考：イーゼル借用希望
 *
 *   【2】
 *   品目：リングピロー
 *   数量：1
 *
 * 書式を読み戻せないとき（導入前の自由記述など）は parseListAnswer が null を返し、
 * 画面は元の文章をそのまま見せる。
 */
import { INPUT_LIMITS } from '@/lib/constants';

export interface ListSheetColumn {
  name: string;
  placeholder: string | null;
  required: boolean;
}

export interface ListSheetConfig {
  /** 1件を表す見出し（例: 「持ち込みアイテム」「撮影カット」）。未指定時は「項目」 */
  itemLabel: string;
  columns: ListSheetColumn[];
  maxRows: number;
}

export type ListSheetRow = Record<string, string>;

export const LIST_SHEET_LIMITS = {
  columns: 8,
  columnName: 24,
  placeholder: 60,
  itemLabel: 20,
  cellValue: 120,
  defaultMaxRows: 30,
  maxRows: 50,
} as const;

const SEP = '：';
const HEADER_RE = /^【\d+】$/;

function str(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().slice(0, max);
  return trimmed === '' ? null : trimmed;
}

/** case_tasks.options（task_templates.default_options）からリスト入力の設定を読む。無ければ null。 */
export function listSheetOf(
  options: Record<string, unknown> | null | undefined,
): ListSheetConfig | null {
  const raw = options?.listSheet;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const sheet = raw as Record<string, unknown>;
  const rawColumns = Array.isArray(sheet.columns) ? sheet.columns : [];

  const columns: ListSheetColumn[] = [];
  for (const item of rawColumns) {
    if (!item || typeof item !== 'object') continue;
    const col = item as Record<string, unknown>;
    const name = str(col.name, LIST_SHEET_LIMITS.columnName)?.replaceAll(SEP, ' ');
    if (!name || columns.some((c) => c.name === name)) continue;
    columns.push({
      name,
      placeholder: str(col.placeholder, LIST_SHEET_LIMITS.placeholder),
      required: Boolean(col.required),
    });
  }
  if (columns.length === 0) return null;

  const rawMax = sheet.maxRows;
  const maxRows =
    typeof rawMax === 'number' && Number.isInteger(rawMax) && rawMax >= 1
      ? Math.min(rawMax, LIST_SHEET_LIMITS.maxRows)
      : LIST_SHEET_LIMITS.defaultMaxRows;

  return {
    itemLabel: str(sheet.itemLabel, LIST_SHEET_LIMITS.itemLabel) ?? '項目',
    columns: columns.slice(0, LIST_SHEET_LIMITS.columns),
    maxRows,
  };
}

/** 空の1行を作る。 */
export function emptyListRow(config: ListSheetConfig): ListSheetRow {
  return Object.fromEntries(config.columns.map((c) => [c.name, '']));
}

/** 初期表示用の回答（空の1行）。 */
export function emptyListAnswer(config: ListSheetConfig): ListSheetRow[] {
  return [emptyListRow(config)];
}

/** その行に1つでも値が入っているか。 */
export function isFilledListRow(row: ListSheetRow, config: ListSheetConfig): boolean {
  return config.columns.some((c) => (row[c.name] ?? '').trim() !== '');
}

/** 回答を保存用の文字に直す。空行は除き、番号を振り直す。全行が空なら空文字。 */
export function formatListAnswer(rows: readonly ListSheetRow[], config: ListSheetConfig): string {
  const filled = rows.filter((row) => isFilledListRow(row, config));
  if (filled.length === 0) return '';
  return filled
    .map((row, index) => {
      const lines = [`【${index + 1}】`];
      for (const col of config.columns) {
        const value = (row[col.name] ?? '').replace(/[\r\n]+/g, ' ').trim();
        if (value !== '') lines.push(`${col.name}${SEP}${value}`);
      }
      return lines.join('\n');
    })
    .join('\n\n');
}

/**
 * 保存された文字を回答に読み戻す。
 * 書式に合わない文字（リスト導入前の自由記述など）は null を返し、元の文章をそのまま見せる。
 */
export function parseListAnswer(
  text: string | null | undefined,
  config: ListSheetConfig,
): ListSheetRow[] | null {
  if (!text || !text.trim()) return null;
  const known = new Set(config.columns.map((c) => c.name));
  const rows: ListSheetRow[] = [];
  let current: ListSheetRow | null = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '') continue;
    if (HEADER_RE.test(line)) {
      current = emptyListRow(config);
      rows.push(current);
      continue;
    }
    if (!current) return null;
    const at = line.indexOf(SEP);
    if (at <= 0) return null;
    const key = line.slice(0, at).trim();
    if (!known.has(key)) return null;
    current[key] = line.slice(at + SEP.length).trim();
  }

  const filled = rows.filter((row) => isFilledListRow(row, config));
  return filled.length > 0 ? filled : null;
}

/**
 * 提出前の確認。問題が無ければ null、あればふたりに見せる文を返す。
 * 一時保存（draft）では呼ばない。
 */
export function listAnswerProblem(
  rows: readonly ListSheetRow[],
  config: ListSheetConfig,
): string | null {
  const filled = rows.filter((row) => isFilledListRow(row, config));
  if (filled.length === 0) return `${config.itemLabel}を1件以上入力してください`;
  if (filled.length > config.maxRows) {
    return `${config.itemLabel}は${config.maxRows}件までにしてください`;
  }
  for (let i = 0; i < filled.length; i++) {
    const row = filled[i]!;
    for (const col of config.columns) {
      if (col.required && (row[col.name] ?? '').trim() === '') {
        return `${i + 1}件目の「${col.name}」を入力してください`;
      }
    }
  }
  if (formatListAnswer(filled, config).length > INPUT_LIMITS.answerText) {
    return `入力内容が長すぎます（全体で${INPUT_LIMITS.answerText}文字以内にしてください）`;
  }
  return null;
}

// ------------------------------------------------------------ T02／K02 編集用の行書式

export interface ListSheetLines {
  itemLabel: string;
  columns: string;
  maxRows: string;
}

const COLS = /[|｜]/;

export function listSheetToLines(config: ListSheetConfig | null): ListSheetLines {
  if (!config) {
    return { itemLabel: '', columns: '', maxRows: String(LIST_SHEET_LIMITS.defaultMaxRows) };
  }
  return {
    itemLabel: config.itemLabel,
    columns: config.columns
      .map((c) =>
        [c.name, c.placeholder ?? '', c.required ? '必須' : ''].join('｜').replace(/｜+$/, ''),
      )
      .join('\n'),
    maxRows: String(config.maxRows),
  };
}

/** 行書式から options.listSheet に入れる値を作る。列が1つも無ければ null。 */
export function linesToListSheet(lines: ListSheetLines): Record<string, unknown> | null {
  const columns = lines.columns
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name = '', second = '', third = ''] = line.split(COLS).map((part) => part.trim());
      // 「列名｜必須」の2列省略形も受け付ける
      if (third === '' && (second === '必須' || second === '*')) {
        return { name, placeholder: null, required: true };
      }
      return {
        name,
        placeholder: second || null,
        required: third === '必須' || third === '*',
      };
    });
  const parsedMax = /^\d+$/.test(lines.maxRows.trim()) ? Number(lines.maxRows.trim()) : undefined;
  const normalized = listSheetOf({
    listSheet: {
      itemLabel: lines.itemLabel.trim() || undefined,
      columns,
      maxRows: parsedMax,
    },
  });
  return normalized ? { ...normalized } : null;
}

/** 「定番の例を入れる」で入れる見本（持ち込みアイテム一覧）。 */
export const LIST_SHEET_EXAMPLE: ListSheetLines = {
  itemLabel: '持ち込みアイテム',
  columns: [
    '品目｜例：ウェルカムボード｜必須',
    '数量｜例：1個｜必須',
    '置く場所・備考｜例：受付／イーゼル借用希望',
  ].join('\n'),
  maxRows: '30',
};
