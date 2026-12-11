import { describe, expect, it } from 'vitest';

import { weddingDaysLabel } from '@/lib/case-display';

describe('weddingDaysLabel (#496)', () => {
  it('挙式前は「あとN日」、当日は「本日」', () => {
    expect(weddingDaysLabel(30)).toBe('あと30日');
    expect(weddingDaysLabel(0)).toBe('本日');
  });

  it('挙式後は「挙式からN日」と出し、マイナスの日数を出さない', () => {
    expect(weddingDaysLabel(-6)).toBe('挙式から6日');
  });
});
