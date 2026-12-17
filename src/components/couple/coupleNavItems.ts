import type { CoupleNavItem } from '@/components/couple/coupleNavActive';

/**
 * 新郎新婦の下部ナビの項目（4-3 全画面共通仕様）。
 *
 * 基本幅 360px で6項目以上が並ぶとラベルが密集するため、常設は「主要4項目＋その他」の5つにする（Issue #368）。
 * 常設の先頭3件は 4-3 が挙げる M01／M02／M04。チャットは日々使う移動先なので常設に残す。
 * 挙式情報・ゲストの出欠・席次・演出・会場・よくある質問・AIに質問・アカウントは「その他」の中に置き、どこからでも2タップで開けるようにする（Issue #448）。
 * マイページ（M01）を入口とする子画面（お知らせ）はホームの children に含める。演出・会場・よくある質問も「その他」から開く（Issue #492）。
 *
 * アイコンは Tabler Icons。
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
    href: '/mypage/guests',
    label: 'ゲストの出欠',
    icon: [
      'M5 7a4 4 0 1 0 8 0a4 4 0 0 0 -8 0',
      'M3 21v-2a4 4 0 0 1 4 -4h4a4 4 0 0 1 4 4v2',
      'M16 3.13a4 4 0 0 1 0 7.75',
      'M21 21v-2a4 4 0 0 0 -3 -3.85',
    ],
  },
  {
    href: '/mypage/seating',
    label: '席次',
    icon: [
      'M4 5a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z',
      'M14 5a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z',
      'M4 15a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z',
      'M14 15a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z',
    ],
  },
  {
    href: '/mypage/stage',
    label: '演出',
    icon: [
      'M12 17.75l-6.172 3.245l1.179 -6.873l-5 -4.867l6.9 -1l3.086 -6.253l3.086 6.253l6.9 1l-5 4.867l1.179 6.873z',
    ],
  },
  {
    href: '/mypage/venue',
    label: '会場',
    icon: [
      'M9 11a3 3 0 1 0 6 0a3 3 0 0 0 -6 0',
      'M17.657 16.657l-4.243 4.243a2 2 0 0 1 -2.827 0l-4.244 -4.243a8 8 0 1 1 11.314 0z',
    ],
  },
  {
    href: '/mypage/faq',
    label: 'よくある質問',
    icon: [
      'M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0',
      'M12 17l0 .01',
      'M12 13.5a1.5 1.5 0 0 1 1 -1.5a2.6 2.6 0 1 0 -3 -4',
    ],
  },
  {
    href: '/mypage/ai',
    label: 'AIに質問',
    icon: [
      'M16 18a2 2 0 0 1 2 2a2 2 0 0 1 2 -2a2 2 0 0 1 -2 -2a2 2 0 0 1 -2 2z',
      'M16 6a2 2 0 0 1 2 2a2 2 0 0 1 2 -2a2 2 0 0 1 -2 -2a2 2 0 0 1 -2 2z',
      'M9 18a6 6 0 0 1 6 -6a6 6 0 0 1 -6 -6a6 6 0 0 1 -6 6a6 6 0 0 1 6 6z',
    ],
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
