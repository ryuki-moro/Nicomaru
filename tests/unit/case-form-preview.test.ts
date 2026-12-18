import { describe, expect, it } from 'vitest';

import { buildTaskPreview } from '@/app/(staff)/cases/new/CaseForm';
import { caseCreateSchema } from '@/lib/validation';

// #495 案件登録のプレビューは期限順に並べる。#909 過去になる期限は登録日に寄せて示す。
describe('buildTaskPreview', () => {
  const plan = {
    templates: [
      { id: 't-early', name: '早いもの', dueOffsetDays: 60 },
      { id: 't-late', name: '直前のもの', dueOffsetDays: 3 },
      { id: 't-mid', name: '中ほど', dueOffsetDays: 30 },
    ],
  };

  it('プランの並びに関係なく期限の早い順に並べる', () => {
    const items = buildTaskPreview(plan, '2030-06-30', '2030-01-01');
    expect(items.map((i) => i.id)).toEqual(['t-early', 't-mid', 't-late']);
    expect(items.map((i) => i.dueDate)).toEqual(['2030-05-01', '2030-05-31', '2030-06-27']);
    expect(items.some((i) => i.movedToToday)).toBe(false);
  });

  it('挙式が近く、今日より前になる期限は今日に寄せて印を付ける（#909）', () => {
    const items = buildTaskPreview(plan, '2030-06-30', '2030-06-01');
    // 同じ期限どうしの並びは名前の比較（ロケール依存）で決まるので、id ごとに確かめる
    expect(Object.fromEntries(items.map((i) => [i.id, [i.dueDate, i.movedToToday]]))).toEqual({
      't-early': ['2030-06-01', true],
      't-mid': ['2030-06-01', true],
      't-late': ['2030-06-27', false],
    });
    expect(items.at(-1)?.id).toBe('t-late');
  });

  it('今日ちょうどの期限は寄せていない扱い', () => {
    const items = buildTaskPreview(plan, '2030-06-30', '2030-06-27');
    expect(items.find((i) => i.id === 't-late')?.movedToToday).toBe(false);
  });

  it('挙式日が未入力やプラン未選択なら空', () => {
    expect(buildTaskPreview(plan, '', '2030-01-01')).toEqual([]);
    expect(buildTaskPreview(undefined, '2030-06-30', '2030-01-01')).toEqual([]);
  });
});

describe('caseCreateSchema の担当と会場 (#495)', () => {
  const valid = {
    weddingDate: '2999-04-01',
    groomName: '模擬 太郎',
    brideName: '模擬 花子',
    contactEmail: 'couple@example.test',
    primaryContact: 'bride',
    contactChannel: 'email',
    planTypeId: '3a8a3b0e-93c4-4c2c-9b8e-6a5d9f1a2b3c',
  };

  it('担当と会場は省略できる', () => {
    expect(caseCreateSchema.strict().safeParse(valid).success).toBe(true);
  });

  it('担当と会場はUUIDだけ受け付ける', () => {
    const id = '4b8a3b0e-93c4-4c2c-9b8e-6a5d9f1a2b3d';
    expect(
      caseCreateSchema.strict().safeParse({ ...valid, primaryPlannerId: id, hallId: id }).success,
    ).toBe(true);
    expect(caseCreateSchema.strict().safeParse({ ...valid, hallId: 'x' }).success).toBe(false);
    expect(caseCreateSchema.strict().safeParse({ ...valid, primaryPlannerId: '' }).success).toBe(
      false,
    );
  });
});
