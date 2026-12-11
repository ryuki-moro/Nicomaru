/**
 * 招待URLの登録で、確認コードを送った後の表示と、再送の上限の案内。
 *   - 待っている間は「送信中…」「確認中…」と出す
 *   - 上限に当たったら、あと何分待てばよいかを示す
 *   - 再送は60秒に3回まで（押し直し1〜2回で止まらない）。デモでは再送の制限を外す
 */
import { describe, expect, it } from 'vitest';

import { submitLabel } from '@/app/(public)/register/[token]/RegisterForm';
import { OTP } from '@/lib/constants';
import { rateLimitedAfter } from '@/lib/d1/auth-limits';

describe('submitLabel', () => {
  it('待っている間は何をしているかを出す', () => {
    expect(submitLabel(null, false)).toBe('登録してマイページへ');
    expect(submitLabel(null, true)).toBe('送信中…');
    expect(submitLabel('verify', false)).toBe('確認してマイページへ');
    expect(submitLabel('verify', true)).toBe('確認中…');
  });
});

describe('rateLimitedAfter', () => {
  it('待ち時間を分で示す（切り上げ・最短1分）', () => {
    expect(rateLimitedAfter(1).message).toContain('1分ほど待ってからもう一度お試しください');
    expect(rateLimitedAfter(61).message).toContain('2分ほど待ってからもう一度お試しください');
    expect(rateLimitedAfter(3000).message).toContain('50分ほど待ってからもう一度お試しください');
    expect(rateLimitedAfter(30).code).toBe('RATE_LIMITED');
  });
});

describe('再送の上限', () => {
  it('60秒に3回まで許し、1時間は5回のまま', () => {
    expect(OTP.resendBurst).toBe(3);
    expect(OTP.resendIntervalSeconds).toBe(60);
    expect(OTP.requestsPerHour).toBe(5);
  });
});
