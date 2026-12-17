// 表形式データ（ゲスト回答）の不備一次チェックの共通処理。
import { describe, expect, it } from 'vitest';

import { AI_INPUT_TEXT_MAX } from '@/lib/ai/assist';
import type { CsvSchemaDefinition } from '@/lib/ai/defectCheck';
import { checkCsvText } from '@/lib/ai/submissionCheck';

const schema: CsvSchemaDefinition = {
  columns: [
    { name: '氏名', required: true },
    { name: '郵便番号', required: true, pattern: '^\\d{3}-?\\d{4}$' },
    { name: '住所', required: false },
  ],
  uniqueBy: ['氏名'],
  maxRows: 300,
};

describe('checkCsvText', () => {
  it('不備のある表で指摘が出て、BOM を除いて行数を数える', () => {
    const csv =
      '\uFEFF氏名,郵便番号,住所,電話\n山田,123-4567,東京都,090\n,1234,大阪府,080\n山田,1234567,,070';
    const result = checkCsvText(csv, schema);
    expect(result.rowCount).toBe(3);
    expect(result.findings.map((f) => f.type)).toEqual(
      expect.arrayContaining(['missing', 'duplicate']),
    );
    expect(result.findings.some((f) => f.column === '郵便番号')).toBe(true);
  });

  it('llmInput は pattern の無い検査対象の列だけを行番号つきで渡す', () => {
    const csv =
      '氏名,郵便番号,住所,電話\n山田 太郎,123-4567,東京都港区,090-0000-0000\n佐藤,765-4321,,080';
    expect(checkCsvText(csv, schema).llmInput).toBe('氏名,住所\n1,山田 太郎,東京都港区\n2,佐藤,');
  });

  it('検査対象の列が無い・空の本文なら llmInput は空', () => {
    expect(checkCsvText('郵便番号,電話\n123-4567,090', schema).llmInput).toBe('');
    expect(checkCsvText('', schema)).toMatchObject({ llmInput: '', rowCount: 0 });
  });

  it('長い llmInput は上限で切る', () => {
    const rows = Array.from({ length: 300 }, (_, i) => `招待客${i},123-4567,沖縄県那覇市`);
    const result = checkCsvText(['氏名,郵便番号,住所', ...rows].join('\n'), schema);
    expect(result.llmInput).toHaveLength(AI_INPUT_TEXT_MAX);
    expect(result.rowCount).toBe(300);
  });
});
