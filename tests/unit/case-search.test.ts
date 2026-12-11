import { describe, expect, it } from 'vitest';

import { caseMatchesKeyword } from '@/lib/case-search';

describe('caseMatchesKeyword (#498)', () => {
  const names = ['青木 太郎', '青木 美咲'];
  const hit = (keyword: string) => caseMatchesKeyword(keyword, 'VENUEA-2028-0001', names);

  it('空白の有無・全角空白・姓名の順に関係なく見つかる', () => {
    for (const keyword of [
      '青木美咲',
      '青木 美咲',
      '青木　美咲',
      '美咲 青木',
      '美咲青木',
      '美咲',
    ]) {
      expect(hit(keyword), keyword).toBe(true);
    }
  });

  it('全角半角と大文字小文字の違いを吸収し、案件番号でも見つかる', () => {
    expect(hit('ｖｅｎｕｅａ－２０２８')).toBe(true);
    expect(caseMatchesKeyword('ＡＢＣ', 'x', ['abc 花子'])).toBe(true);
  });

  it('別の人の姓名をまたいだ語や、含まれない語は一致しない', () => {
    expect(hit('太郎美咲')).toBe(false);
    expect(hit('青木 花子')).toBe(false);
  });

  it('空の検索語は全件一致', () => {
    expect(hit('')).toBe(true);
    expect(hit('　')).toBe(true);
  });
});
