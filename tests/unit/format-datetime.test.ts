import { describe, expect, it } from 'vitest';

import { formatDateTime } from '@/lib/format';

describe('formatDateTime', () => {
  it('タイムゾーンの無いDBの時刻をUTCとして読み、日本時間で表示する', () => {
    expect(formatDateTime('2026-12-11 04:41:54')).toBe('2026/12/11 13:41');
    expect(formatDateTime('2026-12-11 15:30:00')).toBe('2026/12/12 00:30');
    expect(formatDateTime('2026-12-11 04:41')).toBe('2026/12/11 13:41');
  });

  it('T区切り・Z付き・時差付きの値は、そのまま正しく読む', () => {
    expect(formatDateTime('2026-12-11T04:41:54Z')).toBe('2026/12/11 13:41');
    expect(formatDateTime('2026-12-11T04:41:54.123Z')).toBe('2026/12/11 13:41');
    expect(formatDateTime('2026-12-11T13:41:54+09:00')).toBe('2026/12/11 13:41');
  });

  it('空・読めない値は「—」', () => {
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime('')).toBe('—');
    expect(formatDateTime('not a date')).toBe('—');
  });
});
