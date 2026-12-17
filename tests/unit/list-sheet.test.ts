/**
 * リスト入力シート（src/lib/list-sheet.ts）。設定の読み込み・回答の保存書式・提出前の確認。
 */
import { describe, expect, it } from 'vitest';

import {
  emptyListAnswer,
  formatListAnswer,
  linesToListSheet,
  LIST_SHEET_EXAMPLE,
  listAnswerProblem,
  listSheetOf,
  listSheetToLines,
  parseListAnswer,
  type ListSheetConfig,
} from '@/lib/list-sheet';

const config = listSheetOf({
  listSheet: {
    itemLabel: '持ち込みアイテム',
    columns: [
      { name: '品目', placeholder: '例：ウェルカムボード', required: true },
      { name: '数量', placeholder: '例：1個', required: true },
      { name: '備考', placeholder: null, required: false },
    ],
    maxRows: 3,
  },
}) as ListSheetConfig;

describe('listSheetOf', () => {
  it('列が無ければシートにしない', () => {
    expect(listSheetOf({})).toBeNull();
    expect(listSheetOf({ listSheet: { columns: [] } })).toBeNull();
    expect(listSheetOf(null)).toBeNull();
  });

  it('区切りの全角コロンは列名から外し、重複列を落とす', () => {
    const sheet = listSheetOf({
      listSheet: {
        columns: [
          { name: '品目：詳細', required: true },
          { name: '品目 詳細', required: false },
        ],
      },
    });
    expect(sheet?.columns).toEqual([{ name: '品目 詳細', placeholder: null, required: true }]);
    expect(sheet?.itemLabel).toBe('項目');
  });
});

describe('formatListAnswer / parseListAnswer', () => {
  it('保存した文字から同じ回答に戻せる（空行は省き、値の中の記号も壊れない）', () => {
    const rows = [
      { 品目: 'ウェルカムボード', 数量: '1個', 備考: '受付／イーゼル借用希望' },
      { 品目: '', 数量: '', 備考: '' },
      { 品目: 'リングピロー', 数量: '1個', 備考: '' },
    ];
    const text = formatListAnswer(rows, config);
    expect(text).toBe(
      [
        '【1】',
        '品目：ウェルカムボード',
        '数量：1個',
        '備考：受付／イーゼル借用希望',
        '',
        '【2】',
        '品目：リングピロー',
        '数量：1個',
      ].join('\n'),
    );
    expect(parseListAnswer(text, config)).toEqual([
      { 品目: 'ウェルカムボード', 数量: '1個', 備考: '受付／イーゼル借用希望' },
      { 品目: 'リングピロー', 数量: '1個', 備考: '' },
    ]);
  });

  it('リスト導入前の自由記述は読み戻さない', () => {
    expect(parseListAnswer('ウェルカムボードを1つ持ち込みます', config)).toBeNull();
    expect(parseListAnswer('【1】\n未知の列：テスト', config)).toBeNull();
    expect(parseListAnswer('', config)).toBeNull();
  });
});

describe('listAnswerProblem', () => {
  it('1件も入力が無ければ止める', () => {
    expect(listAnswerProblem(emptyListAnswer(config), config)).toBe(
      '持ち込みアイテムを1件以上入力してください',
    );
  });

  it('必須項目が空の行があれば件数と項目名を示す', () => {
    expect(
      listAnswerProblem(
        [
          { 品目: 'ボード', 数量: '1', 備考: '' },
          { 品目: 'リングピロー', 数量: '', 備考: '挙式で使用' },
        ],
        config,
      ),
    ).toBe('2件目の「数量」を入力してください');
  });

  it('最大件数を超えたら止める', () => {
    const rows = Array.from({ length: 4 }, (_, i) => ({
      品目: `品目${i + 1}`,
      数量: '1',
      備考: '',
    }));
    expect(listAnswerProblem(rows, config)).toBe('持ち込みアイテムは3件までにしてください');
  });

  it('必須項目が揃っていれば任意項目が空でも通る', () => {
    expect(
      listAnswerProblem([{ 品目: 'ウェルカムボード', 数量: '1個', 備考: '' }], config),
    ).toBeNull();
  });
});

describe('テンプレート編集の行書式', () => {
  it('定番の例を行書式から読み込み、書き戻しても同じになる', () => {
    const sheet = listSheetOf({ listSheet: linesToListSheet(LIST_SHEET_EXAMPLE) });
    expect(sheet?.itemLabel).toBe('持ち込みアイテム');
    expect(sheet?.columns).toHaveLength(3);
    expect(sheet?.columns.map((c) => c.required)).toEqual([true, true, false]);
    expect(listSheetToLines(sheet)).toEqual(LIST_SHEET_EXAMPLE);
  });
});
