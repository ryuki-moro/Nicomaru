import { describe, expect, it } from 'vitest';

import { activeCoupleNavItem, isCoupleNavActive } from '@/components/couple/coupleNavActive';
import { COUPLE_NAV_MORE, COUPLE_NAV_PRIMARY } from '@/components/couple/coupleNavItems';

const labels = (items: readonly { label: string }[]) => items.map((item) => item.label);
const ALL = [...COUPLE_NAV_PRIMARY, ...COUPLE_NAV_MORE];

describe('新郎新婦の下部ナビの項目（Issue #368）', () => {
  it('常設は「その他」を含めて5項目以内にする', () => {
    expect(labels(COUPLE_NAV_PRIMARY)).toEqual(['ホーム', 'やること', '準備の流れ', 'チャット']);
    expect(COUPLE_NAV_PRIMARY.length + 1).toBeLessThanOrEqual(5);
  });

  it('挙式情報とアカウントは「その他」から開ける', () => {
    expect(labels(COUPLE_NAV_MORE)).toEqual(['挙式情報', 'アカウント']);
  });

  it('これまでの6つの移動先をすべて残し、重複させない', () => {
    const hrefs = ALL.map((item) => item.href);
    expect([...hrefs].sort()).toEqual(
      [
        '/mypage',
        '/mypage/tasks',
        '/mypage/timeline',
        '/mypage/case',
        '/mypage/chat',
        '/mypage/account',
      ].sort(),
    );
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
});

describe('「その他」にまとめた画面の現在地', () => {
  it('挙式情報・アカウントを開いているときは、その項目を返す', () => {
    expect(activeCoupleNavItem(COUPLE_NAV_MORE, '/mypage/case')?.label).toBe('挙式情報');
    expect(activeCoupleNavItem(COUPLE_NAV_MORE, '/mypage/account')?.label).toBe('アカウント');
  });

  it('常設の項目の画面では返さない', () => {
    for (const path of ['/mypage', '/mypage/notifications', '/mypage/tasks', '/mypage/chat']) {
      expect(activeCoupleNavItem(COUPLE_NAV_MORE, path)).toBeUndefined();
    }
  });

  it('どの画面でも現在地になる項目は1つだけ', () => {
    for (const path of [
      '/mypage',
      '/mypage/notifications',
      '/mypage/tasks/abc',
      '/mypage/timeline',
      '/mypage/case',
      '/mypage/chat',
      '/mypage/account',
    ]) {
      expect(ALL.filter((item) => isCoupleNavActive(item, path))).toHaveLength(1);
    }
  });
});
