import { describe, expect, it } from 'vitest';
import { linkAnswerOf, linkAnswerProblem, safeLinkHref } from '@/lib/link-answer';

describe('共有リンクで受け取るやること', () => {
  it('options.linkAnswer があるときだけ設定を返し、見出しは既定値で補う', () => {
    expect(linkAnswerOf(null)).toBeNull();
    expect(linkAnswerOf({ maxLength: 100 })).toBeNull();
    expect(linkAnswerOf({ linkAnswer: {} })).toEqual({ label: '共有リンク（URL）', hint: null });
    expect(linkAnswerOf({ linkAnswer: { label: ' 動画のURL ', hint: '30日以上' } })).toEqual({
      label: '動画のURL',
      hint: '30日以上',
    });
  });

  it('http/https のURLだけを受け付ける', () => {
    expect(linkAnswerProblem('https://example.test/movie')).toBeNull();
    expect(linkAnswerProblem('  ')).toBe('共有リンクを入力してください');
    expect(linkAnswerProblem('動画を送りました')).not.toBeNull();
    expect(linkAnswerProblem('javascript:alert(1)')).not.toBeNull();
    expect(linkAnswerProblem(`https://example.test/${'a'.repeat(2000)}`)).toBe(
      'リンクが長すぎます',
    );
  });

  it('画面でリンクにするのは安全なURLだけ', () => {
    expect(safeLinkHref(' https://example.test/a ')).toBe('https://example.test/a');
    expect(safeLinkHref('javascript:alert(1)')).toBeNull();
    expect(safeLinkHref(null)).toBeNull();
  });
});
