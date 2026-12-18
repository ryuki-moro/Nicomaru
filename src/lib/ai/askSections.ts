/** AIに渡す案件データの節と、画面への入口（#893）。 */
export const ASK_SECTIONS = [
  'case',
  'timeline',
  'tasks',
  'guests',
  'seating',
  'stage',
  'notifications',
  'chat',
] as const;
export type AskSection = (typeof ASK_SECTIONS)[number];

export const ASK_SECTION_LINKS: Record<AskSection, { title: string; href: string }> = {
  case: { title: '挙式情報', href: '/mypage/case' },
  timeline: { title: '準備の流れ', href: '/mypage/timeline' },
  tasks: { title: 'やること', href: '/mypage/tasks' },
  guests: { title: 'ゲストの出欠', href: '/mypage/guests' },
  seating: { title: '席次', href: '/mypage/seating' },
  stage: { title: '演出', href: '/mypage/stage' },
  notifications: { title: 'お知らせ', href: '/mypage/notifications' },
  chat: { title: 'チャット', href: '/mypage/chat' },
};
