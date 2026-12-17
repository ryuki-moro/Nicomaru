/**
 * 表形式データ（ゲストの出欠回答など）の不備一次チェック（機能9-4）の共通処理。
 *
 * ①ルールベース（必須欠損・重複・形式違反・行数チェック）を決定的に判定し、
 * ②ローカルLLMへ渡す最小限のテキスト（自由入力列のみ・行番号つき）を組み立てる。
 * ゲスト回答チェック（guestCheck.ts）から利用する。
 */

import { AI_INPUT_TEXT_MAX } from '@/lib/ai/assist';
import {
  checkCsvDefects,
  parseCsv,
  type CsvSchemaDefinition,
  type DefectFinding,
} from '@/lib/ai/defectCheck';

export interface CsvCheckResult {
  /** ①ルールベースの指摘 */
  findings: DefectFinding[];
  /** ②へ渡す、検査対象列だけに絞った本文 */
  llmInput: string;
  rowCount: number;
}

/**
 * ②へ渡す本文を作る。
 *
 * 表記ゆれ・敬称の判定に要るのは「文字列として書かれた値」なので、
 * schema.columns のうち pattern を持たない列（＝氏名・住所のような自由入力）に絞る。
 * pattern 付きの列（郵便番号・電話番号）は①が決定的に判定できるうえ、
 * 表記ゆれの対象にもならないため渡さない。
 */
function buildLlmInput(rows: string[][], schema: CsvSchemaDefinition): string {
  if (rows.length === 0) return '';
  const header = rows[0].map((h) => h.trim());
  const targets = schema.columns
    .filter((c) => c.pattern === undefined)
    .map((c) => ({ name: c.name, index: header.indexOf(c.name) }))
    .filter((c) => c.index !== -1);
  if (targets.length === 0) return '';

  const lines = [targets.map((t) => t.name).join(',')];
  rows.slice(1).forEach((cells, i) => {
    lines.push(`${i + 1},${targets.map((t) => (cells[t.index] ?? '').trim()).join(',')}`);
  });

  const text = lines.join('\n');
  return text.length > AI_INPUT_TEXT_MAX ? text.slice(0, AI_INPUT_TEXT_MAX) : text;
}

/** 表テキストに①ルールベースをかけ、②用の最小入力を作る。 */
export function checkCsvText(raw: string, schema: CsvSchemaDefinition): CsvCheckResult {
  const text = raw.replace(/^\uFEFF/, '');
  const rows = parseCsv(text);

  return {
    findings: checkCsvDefects(text, schema),
    llmInput: buildLlmInput(rows, schema),
    rowCount: Math.max(0, rows.length - 1),
  };
}
