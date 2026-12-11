import { describe, expect, it } from 'vitest';
import { choiceDetailsOf, compactChoiceDetails } from '@/lib/choice-details';
import { taskTemplateSchema } from '@/lib/validation';

describe('選択肢ごとの内容（料理コース・引出物）', () => {
  const choices = ['スタンダード', 'グレードアップ'];

  it('choices にある選択肢の説明だけを返し、危ないリンクは落とす', () => {
    const details = choiceDetailsOf(
      {
        choices,
        choiceDetails: {
          スタンダード: { description: ' 前菜・魚・肉 ', url: 'https://example.test/menu' },
          グレードアップ: { description: '', url: 'javascript:alert(1)' },
          なくなったコース: { description: '古い説明' },
        },
      },
      choices,
    );
    expect(details).toEqual({
      スタンダード: { description: '前菜・魚・肉', url: 'https://example.test/menu' },
    });
    expect(choiceDetailsOf(null, choices)).toEqual({});
    expect(choiceDetailsOf({ choiceDetails: ['x'] }, choices)).toEqual({});
    // Object のプロトタイプの名前を選択肢にしても拾わない
    expect(choiceDetailsOf({ choiceDetails: {} }, ['toString'])).toEqual({});
  });

  it('保存用に空の項目と choices にない選択肢を落とす', () => {
    expect(
      compactChoiceDetails(
        {
          スタンダード: { description: ' 前菜 ', url: '' },
          グレードアップ: { description: '', url: '' },
          消した選択肢: { description: '残さない' },
        },
        choices,
      ),
    ).toEqual({ スタンダード: { description: '前菜' } });
  });

  it('テンプレートの保存では http/https 以外のリンクと長すぎる説明を断る', () => {
    const base = {
      name: '料理コースの選択',
      submissionFormat: 'select',
      dueOffsetDays: 40,
      importance: 'important',
    };
    const ok = taskTemplateSchema.safeParse({
      ...base,
      defaultOptions: {
        choices,
        choiceDetails: { スタンダード: { description: '前菜', url: 'https://example.test' } },
      },
    });
    expect(ok.success).toBe(true);
    const badUrl = taskTemplateSchema.safeParse({
      ...base,
      defaultOptions: { choices, choiceDetails: { スタンダード: { url: 'javascript:alert(1)' } } },
    });
    expect(badUrl.success).toBe(false);
    const tooLong = taskTemplateSchema.safeParse({
      ...base,
      defaultOptions: {
        choices,
        choiceDetails: { スタンダード: { description: 'あ'.repeat(501) } },
      },
    });
    expect(tooLong.success).toBe(false);
  });
});
