import { describe, expect, it } from 'vitest';

import { activeCoupleNavItem, isCoupleNavActive } from '@/components/couple/coupleNavActive';
import { COUPLE_NAV_MORE, COUPLE_NAV_PRIMARY } from '@/components/couple/coupleNavItems';

const labels = (items: readonly { label: string }[]) => items.map((item) => item.label);
const ALL = [...COUPLE_NAV_PRIMARY, ...COUPLE_NAV_MORE];

describe('新郎新婦の下部ナビの項目（Issue #368・#448）', () => {
  it('常設は「その他」を含めて5項目以内にする', () => {
    expect(labels(COUPLE_NAV_PRIMARY)).toEqual(['ホーム', 'やること', '準備の流れ', 'チャット']);
    expect(COUPLE_NAV_PRIMARY.length + 1).toBeLessThanOrEqual(5);
  });

  it('挙式情報・ゲストの出欠・席次・演出・会場・よくある質問・AIに質問・アカウントは「その他」から2タップで開ける', () => {
    expect(labels(COUPLE_NAV_MORE)).toEqual([
      '挙式情報',
      'ゲストの出欠',
      '席次',
      '演出',
      '会場',
      'よくある質問',
      'AIに質問',
      'アカウント',
    ]);
  });

  it('主要な移動先をすべて備え、重複させない', () => {
    const hrefs = ALL.map((item) => item.href);
    expect([...hrefs].sort()).toEqual(
      [
        '/mypage',
        '/mypage/tasks',
        '/mypage/timeline',
        '/mypage/case',
        '/mypage/guests',
        '/mypage/seating',
        '/mypage/stage',
        '/mypage/venue',
        '/mypage/faq',
        '/mypage/chat',
        '/mypage/ai',
        '/mypage/account',
      ].sort(),
    );
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
});

describe('「その他」にまとめた画面の現在地', () => {
  it('挙式情報・ゲストの出欠・席次・アカウントを開いているときは、その項目を返す', () => {
    expect(activeCoupleNavItem(COUPLE_NAV_MORE, '/mypage/case')?.label).toBe('挙式情報');
    expect(activeCoupleNavItem(COUPLE_NAV_MORE, '/mypage/guests')?.label).toBe('ゲストの出欠');
    expect(activeCoupleNavItem(COUPLE_NAV_MORE, '/mypage/seating')?.label).toBe('席次');
    expect(activeCoupleNavItem(COUPLE_NAV_MORE, '/mypage/account')?.label).toBe('アカウント');
    expect(activeCoupleNavItem(COUPLE_NAV_MORE, '/mypage/stage')?.label).toBe('演出');
    expect(activeCoupleNavItem(COUPLE_NAV_MORE, '/mypage/venue')?.label).toBe('会場');
    expect(activeCoupleNavItem(COUPLE_NAV_MORE, '/mypage/faq')?.label).toBe('よくある質問');
    expect(activeCoupleNavItem(COUPLE_NAV_MORE, '/mypage/ai')?.label).toBe('AIに質問');
  });

  it('常設の項目とその子画面では返さない', () => {
    for (const path of ['/mypage', '/mypage/notifications', '/mypage/tasks', '/mypage/chat']) {
      expect(activeCoupleNavItem(COUPLE_NAV_MORE, path)).toBeUndefined();
    }
  });

  it('お知らせはホームを現在地にする', () => {
    const home = COUPLE_NAV_PRIMARY[0];
    expect(isCoupleNavActive(home, '/mypage/notifications')).toBe(true);
    for (const path of ['/mypage/venue', '/mypage/stage', '/mypage/faq']) {
      expect(isCoupleNavActive(home, path)).toBe(false);
    }
  });

  it('どの画面でも現在地になる項目は1つだけ', () => {
    for (const path of [
      '/mypage',
      '/mypage/notifications',
      '/mypage/venue',
      '/mypage/stage',
      '/mypage/faq',
      '/mypage/tasks',
      '/mypage/tasks/abc',
      '/mypage/timeline',
      '/mypage/case',
      '/mypage/guests',
      '/mypage/seating',
      '/mypage/chat',
      '/mypage/ai',
      '/mypage/account',
    ]) {
      expect(ALL.filter((item) => isCoupleNavActive(item, path))).toHaveLength(1);
    }
  });
});
