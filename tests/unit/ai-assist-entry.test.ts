// AI結果の採用判定と、AIへ渡す本文の切り詰め（#641）。
import { describe, expect, it } from 'vitest';

import { AI_INPUT_TEXT_MAX, adoptedOutput, trimForAi } from '@/lib/ai/assist';

describe('adoptedOutput', () => {
  const output = { labels: ['日程'], confidence: 0.4 };
  const reviewed = { labels: ['費用'], confidence: 1 };

  it('確認済みの出力を元の出力より優先する', () => {
    expect(adoptedOutput('classification', { output, reviewed_output: reviewed })).toEqual(
      reviewed,
    );
  });

  it('確認済みが無ければ元の出力を使う', () => {
    expect(adoptedOutput('classification', { output, reviewed_output: null })).toEqual(output);
  });

  it('ジョブ・出力が無ければ null', () => {
    expect(adoptedOutput('classification', null)).toBeNull();
    expect(adoptedOutput('classification', undefined)).toBeNull();
    expect(adoptedOutput('classification', { output: null, reviewed_output: null })).toBeNull();
  });

  it('形が今のスキーマに合わなければ null', () => {
    expect(
      adoptedOutput('classification', {
        output: { labels: [], confidence: 2 },
        reviewed_output: null,
      }),
    ).toBeNull();
    expect(adoptedOutput('draft', { output: 'text', reviewed_output: null })).toBeNull();
  });

  it('スキーマの既定値を補って返す', () => {
    expect(adoptedOutput('draft', { output: { text: '下書き' }, reviewed_output: null })).toEqual({
      text: '下書き',
      cautions: [],
    });
  });
});

describe('trimForAi', () => {
  it('空・空白だけ・未指定は null', () => {
    expect(trimForAi(null)).toBeNull();
    expect(trimForAi(undefined)).toBeNull();
    expect(trimForAi('   \n')).toBeNull();
  });

  it('前後の空白を落とし、上限以内はそのまま返す', () => {
    expect(trimForAi('  席次の相談です  ')).toBe('席次の相談です');
    expect(trimForAi('あ'.repeat(AI_INPUT_TEXT_MAX))).toHaveLength(AI_INPUT_TEXT_MAX);
  });

  it('上限を超える長文は先頭から上限まで切り詰める', () => {
    const text = 'い'.repeat(AI_INPUT_TEXT_MAX) + 'ここは渡さない';
    expect(trimForAi(text)).toBe('い'.repeat(AI_INPUT_TEXT_MAX));
  });
});
