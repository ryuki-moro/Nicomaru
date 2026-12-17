/**
 * #405 ゲストの編集内容を保存してから確認済みにする。
 *   - 編集欄の入力から、変わった項目だけを送る内容を作る
 *   - 「保存して確認済みにする」は修正と checked: true を1回のPATCHで送る（API の検証も通る）
 */
import { describe, expect, it } from 'vitest';

import { buildGuestReview } from '@/components/guests/GuestResponseBrowser';
import { guestReviewSchema } from '@/lib/validation';

const saved = { relationship: 'friend' as const, seatRole: null, customSeatTitle: null };
const unchanged = { relationship: 'friend' as const, seatRole: '' as const, seatTitle: '' };

describe('buildGuestReview', () => {
  it('変わっていなければ何も送らない', () => {
    expect(buildGuestReview(saved, unchanged)).toEqual({});
  });

  it('肩書きの変更だけを送る（前後の空白は除く）', () => {
    expect(buildGuestReview(saved, { ...unchanged, seatTitle: ' 友人代表 ' })).toEqual({
      seatTitle: '友人代表',
    });
  });

  it('保存して確認済みにするときは、修正と確認を一緒に送る', () => {
    const review = buildGuestReview(saved, { ...unchanged, seatTitle: '友人代表' }, true);
    expect(review).toEqual({ seatTitle: '友人代表', checked: true });
    expect(guestReviewSchema.safeParse(review).success).toBe(true);
  });

  it('修正がなくても、確認済みにする内容は送れる', () => {
    const review = buildGuestReview(saved, unchanged, true);
    expect(review).toEqual({ checked: true });
    expect(guestReviewSchema.safeParse(review).success).toBe(true);
  });

  it('お名前・ふりがなの直しは変わったときだけ送り、空のふりがなは null にする', () => {
    const named = { ...saved, fullName: '佐藤 花子様', kana: 'さとう はなこ' };
    const input = { ...unchanged, fullName: '佐藤 花子様', kana: 'さとう はなこ' };
    expect(buildGuestReview(named, input)).toEqual({});
    const review = buildGuestReview(named, { ...input, fullName: ' 佐藤 花子 ', kana: ' ' }, true);
    expect(review).toEqual({ fullName: '佐藤 花子', kana: null, checked: true });
    expect(guestReviewSchema.safeParse(review).success).toBe(true);
  });

  it('肩書きを空にすると自動の候補に戻す（null）', () => {
    expect(buildGuestReview({ ...saved, customSeatTitle: '友人代表' }, unchanged, true)).toEqual({
      seatTitle: null,
      checked: true,
    });
  });
});
