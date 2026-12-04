import type { CoupleNavItem } from '@/components/couple/coupleNavActive';

/**
 * 新郎新婦の下部ナビの項目（4-3 全画面共通仕様）。
 *
 * 基本幅 360px で6項目が並ぶとラベルが密集するため、常設は「主要4項目＋その他」の5つにする（Issue #368）。
 * 常設の先頭3件は 4-3 が挙げる M01／M02／M04。チャットは日々使う移動先なので常設に残す。
 * K02（案件詳細の couple 向け表示＝挙式情報）は 4-3 に導線の定義が無く、アカウントは設定の位置づけなので、
 * この2つは「その他」の中に置く。6つの移動先はどれも残す。
 *
 * アイコンは Tabler Icons（design_guide 6）。
 */
export const COUPLE_NAV_PRIMARY: readonly CoupleNavItem[] = [
  {
    href: '/mypage',
    label: 'ホーム',
    children: ['/mypage/notifications'],
    icon: [
      'M5 12l-2 0l9 -9l9 9l-2 0',
      'M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-7',
      'M9 21v-6a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v6',
    ],
  },
  {
    href: '/mypage/tasks',
    label: 'やること',
    icon: [
      'M9 5h-2a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-12a2 2 0 0 0 -2 -2h-2',
      'M9 5a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2z',
      'M9 12l.01 0',
      'M13 12l2 0',
      'M9 16l.01 0',
      'M13 16l2 0',
    ],
  },
  {
    href: '/mypage/timeline',
    label: '準備の流れ',
    icon: [
      'M4 7a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-12z',
      'M16 3v4',
      'M8 3v4',
      'M4 11h16',
    ],
  },
  {
    href: '/mypage/chat',
    label: 'チャット',
    icon: [
      'M3 20l1.3 -3.9a9 8 0 1 1 3.4 2.9l-4.7 1',
      'M12 12l0 .01',
      'M8 12l0 .01',
      'M16 12l0 .01',
    ],
  },
];

/** 「その他」の中に置く項目。 */
export const COUPLE_NAV_MORE: readonly CoupleNavItem[] = [
  {
    href: '/mypage/case',
    label: '挙式情報',
    icon: ['M19.5 12.572l-7.5 7.428l-7.5 -7.428a5 5 0 1 1 7.5 -6.566a5 5 0 1 1 7.5 6.572'],
  },
  {
    href: '/mypage/account',
    label: 'アカウント',
    icon: ['M8 7a4 4 0 1 0 8 0a4 4 0 0 0 -8 0', 'M6 21v-2a4 4 0 0 1 4 -4h4a4 4 0 0 1 4 4v2'],
  },
];

/** 「その他」ボタンのアイコン（Tabler Icons: dots）。 */
export const COUPLE_NAV_MORE_ICON: readonly string[] = [
  'M4 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0',
  'M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0',
  'M18 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0',
];
