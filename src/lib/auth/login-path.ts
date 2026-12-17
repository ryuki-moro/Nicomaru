/**
 * ログイン画面の入口。新郎新婦とスタッフで画面を分ける。
 *
 *   - /login       新郎新婦（メールの確認コード）
 *   - /login/staff プランナー・式場管理者・システム管理者（メールアドレス＋パスワード）
 *
 * 未ログインで開いた画面（?next=）から、どちらの入口へ送るかを決める。
 * マイページ（/mypage 以下）は新郎新婦の画面、それ以外の保護画面はスタッフの画面。
 * 行き先が分からないときは新郎新婦の入口にする（利用者の大半が新郎新婦のため）。
 * 入口を分けるのは見た目だけで、方式の可否はサーバー側で役割ごとに判定する。
 */
export const COUPLE_LOGIN_PATH = '/login';
export const STAFF_LOGIN_PATH = '/login/staff';

/** 戻り先のパスが新郎新婦の画面か */
function isCouplePath(path: string): boolean {
  return path === '/mypage' || path.startsWith('/mypage/');
}

/** 戻り先（normalizeNext 済み）に合うログイン画面のパス */
export function loginPathFor(next: string | null | undefined): string {
  if (!next) return COUPLE_LOGIN_PATH;
  const path = next.split('?')[0];
  return isCouplePath(path) ? COUPLE_LOGIN_PATH : STAFF_LOGIN_PATH;
}

/** 戻り先を ?next= に載せたログイン画面の URL */
export function loginHrefFor(next: string | null | undefined): string {
  const path = loginPathFor(next);
  return next ? `${path}?next=${encodeURIComponent(next)}` : path;
}
