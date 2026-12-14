import { describe, expect, it } from 'vitest';

import { caseTaskCreateSchema, followLogSchema } from '@/lib/validation';
import { CONTACT_CHANNEL_LABEL, FOLLOW_METHOD_LABEL, FOLLOW_METHODS } from '@/lib/constants';

/**
 * isoDate が「形式は合っているが存在しない日付」を弾くことの回帰テスト。
 * 引き継ぎ文書（docs/archive/Claudeへの引き継ぎ_20261030.md）の既存指摘への対応。
 */
const baseTask = {
  title: 'テストタスク',
  submissionFormat: 'text' as const,
  allowedFileTypes: [],
};

const dueDateOk = (dueDate: string) =>
  caseTaskCreateSchema.safeParse({ ...baseTask, dueDate }).success;

describe('isoDate（caseTaskCreateSchema.dueDate）', () => {
  it('実在する日付は通す', () => {
    expect(dueDateOk('2028-02-28')).toBe(true);
    expect(dueDateOk('2028-12-31')).toBe(true);
  });

  it('うるう年の2月29日は通す', () => {
    expect(dueDateOk('2028-02-29')).toBe(true);
  });

  it('存在しない日付（2月31日）を弾く', () => {
    expect(dueDateOk('2028-02-31')).toBe(false);
  });

  it('うるう年でない年の2月29日を弾く', () => {
    expect(dueDateOk('2027-02-29')).toBe(false);
  });

  it('13月・4月31日を弾く', () => {
    expect(dueDateOk('2028-13-01')).toBe(false);
    expect(dueDateOk('2028-04-31')).toBe(false);
  });

  it('形式が違う文字列を弾く', () => {
    expect(dueDateOk('2028/02/28')).toBe(false);
    expect(dueDateOk('2028-2-8')).toBe(false);
  });
});

describe('LINE連携終了後のフォロー方法', () => {
  it('新しいフォロー記録ではLINEを選べず、旧ログ表示用の名称は残す', () => {
    expect(FOLLOW_METHODS).not.toContain('line');
    expect(FOLLOW_METHOD_LABEL.line).toBe('LINE');
    expect(CONTACT_CHANNEL_LABEL.line).toBe('公式LINE');
    expect(
      followLogSchema.safeParse({
        method: 'line',
        followedAt: '2026-11-06T10:00:00Z',
        note: null,
      }).success,
    ).toBe(false);
  });
});
