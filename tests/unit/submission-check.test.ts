// 提出CSVの不備チェックの入口（#641）。
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AI_INPUT_TEXT_MAX } from '@/lib/ai/assist';
import type { CsvSchemaDefinition } from '@/lib/ai/defectCheck';
import { checkCsvText, csvSchemaOf, looksLikeCsv } from '@/lib/ai/submissionCheck';

const schema: CsvSchemaDefinition = {
  columns: [
    { name: '氏名', required: true },
    { name: '郵便番号', required: true, pattern: '^\\d{3}-?\\d{4}$' },
    { name: '住所', required: false },
  ],
  uniqueBy: ['氏名'],
  maxRows: 300,
};

afterEach(() => vi.restoreAllMocks());

describe('looksLikeCsv', () => {
  it('MIME が CSV・テキストなら CSV として扱う', () => {
    expect(looksLikeCsv('list.txt', 'text/csv')).toBe(true);
    expect(looksLikeCsv(null, 'application/vnd.ms-excel; text/plain')).toBe(true);
  });

  it('MIME が空なら拡張子だけで判定する', () => {
    expect(looksLikeCsv('招待客.CSV', '')).toBe(true);
    expect(looksLikeCsv('招待客.csv', null)).toBe(true);
    expect(looksLikeCsv('招待客.xlsx', '')).toBe(false);
    expect(looksLikeCsv(null, null)).toBe(false);
  });

  it('CSV 以外の MIME と拡張子は CSV にしない', () => {
    expect(looksLikeCsv('photo.png', 'image/png')).toBe(false);
  });
});

describe('csvSchemaOf', () => {
  it('設定が無い宿題では null（勝手な列名を仮定しない）', () => {
    expect(csvSchemaOf(null)).toBeNull();
    expect(csvSchemaOf({})).toBeNull();
    expect(csvSchemaOf({ csvSchema: null })).toBeNull();
  });

  it('形が正しくない設定は警告を出して null', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(csvSchemaOf({ csvSchema: { columns: [{ name: '' }] } })).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
  });

  it('正しい設定は既定値を補って返す', () => {
    expect(csvSchemaOf({ csvSchema: { columns: [{ name: '氏名' }] } })).toMatchObject({
      columns: [{ name: '氏名', required: false }],
    });
  });
});

describe('checkCsvText', () => {
  it('不備のある CSV で指摘が出て、BOM を除いて行数を数える', () => {
    const csv =
      '﻿氏名,郵便番号,住所,電話\n山田,123-4567,東京都,090\n,1234,大阪府,080\n山田,1234567,,070';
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
