import { describe, expect, it } from 'vitest';

import { initialPlanTypeId } from '@/app/(staff)/cases/new/CaseForm';
import { caseCreateSchema } from '@/lib/validation';

// #393 新規案件のプラン種別は、選択肢が複数あるとき明示的に選ばせる。
describe('initialPlanTypeId', () => {
  it('有効なプランが複数あるときは未選択（選択してください）から始める', () => {
    expect(initialPlanTypeId([{ id: 'plan-a' }, { id: 'plan-b' }])).toBe('');
  });

  it('プランが1件だけのときはそのプランを初期選択にする', () => {
    expect(initialPlanTypeId([{ id: 'plan-a' }])).toBe('plan-a');
  });

  it('プランが0件のときは空のまま（ページ側で #173 の案内を出す）', () => {
    expect(initialPlanTypeId([])).toBe('');
  });
});

describe('caseCreateSchema のプラン種別', () => {
  const valid = {
    weddingDate: '2999-04-01',
    weddingTime: null,
    groomName: '模擬 太郎',
    brideName: '模擬 花子',
    contactEmail: 'couple@example.test',
    primaryContact: 'bride',
    contactChannel: 'email',
    guestCount: null,
    planTypeId: '00000000-0000-4000-8000-000000000001',
  };

  it('未選択（空文字）はプラン欄のエラーとして拒否する', () => {
    const result = caseCreateSchema.strict().safeParse({ ...valid, planTypeId: '' });
    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: ['planTypeId'], message: 'プラン種別を選択してください' }),
    ]);
  });

  it('プランを選んでいれば受け付ける', () => {
    expect(caseCreateSchema.strict().safeParse(valid).success).toBe(true);
  });
});
