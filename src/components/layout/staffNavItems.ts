import type { Role } from '@/lib/constants';

/**
 * planner／admin／system_admin 側の全画面に常設するグローバルナビ（ヘッダー内の横並び）。
 *
 * 出す項目は各画面のロール判定と揃える。開けない画面への導線は出さない（4-3）。
 *   - プランとやること（T01〜T03）は admin のみ。2画面を1項目にまとめ、画面内のタブで切り替える
 *   - 利用者管理は admin／system_admin
 *   - 式場管理・利用状況（S01〜S03）は system_admin のみ
 *   - 案件・チャット・提出物・通知は planner／admin だけ。system_admin は式場と職員の管理に絞る
 *   - 会場（ホールの実寸、#412）は planner／admin。system_admin は式場詳細から開く
 * 「式場一覧」は画面のパンくず・見出しと同じ名前になるため、ナビ側は「式場管理」と短くして、
 * リンク名が重ならないようにする。
 */
export interface NavItem {
  href: string;
  label: string;
  roles: readonly Role[];
  /** href 以外に、この項目を現在地として扱う画面 */
  match?: readonly string[];
}

const ITEMS: readonly NavItem[] = [
  { href: '/dashboard', label: 'ダッシュボード', roles: ['planner', 'admin', 'system_admin'] },
  { href: '/cases', label: '案件一覧', roles: ['planner', 'admin'] },
  { href: '/chats', label: 'チャット', roles: ['planner', 'admin'] },
  { href: '/submissions', label: '提出物確認', roles: ['planner', 'admin'] },
  { href: '/notifications', label: '通知履歴', roles: ['planner', 'admin'] },
  { href: '/halls', label: '会場', roles: ['planner', 'admin'], match: ['/venues'] },
  { href: '/plan-types', label: 'プランとやること', roles: ['admin'], match: ['/templates'] },
  { href: '/knowledge', label: 'よくある質問の資料', roles: ['admin'] },
  { href: '/venues', label: '式場管理', roles: ['system_admin'] },
  // 名前は立場で変わる（usersLabelFor）。同じ画面でも管理する相手が違うため。
  { href: '/users', label: '利用者管理', roles: ['admin', 'system_admin'] },
  { href: '/system', label: '利用状況', roles: ['system_admin'] },
];

/** ロールが開ける画面だけを並び順のまま返す。 */
export function staffNavItemsFor(role: Role): readonly NavItem[] {
  return ITEMS.filter((item) => item.roles.includes(role)).map((item) =>
    item.href === '/users' ? { ...item, label: usersLabelFor(role) } : item,
  );
}

/** 利用者管理（U01）の画面名。system_admin は式場管理者とプランナー、admin は自式場のプランナーを扱う。 */
export function usersLabelFor(role: Role): string {
  return role === 'system_admin' ? '職員管理' : 'プランナー管理';
}

/** 利用者登録（U02）で作られる種別。表4-19 の自動設定と同じ規則。 */
export function createdRoleLabelFor(role: Role): string {
  return role === 'system_admin' ? '式場管理者' : 'プランナー';
}
