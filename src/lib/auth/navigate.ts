/**
 * ログイン・ログアウトなど、セッションが切り替わった直後の画面遷移。
 *
 * クライアントルーター（router.replace + router.refresh）を使わず、ページ全体を読み直す。
 *
 * 以前は router.replace('/') の直後に router.refresh() を呼んでいた。`/` はサーバー側で
 * redirect() して役割ごとの着地点へ振り分けるため、クライアントでは
 * 「`/` の確定 → RedirectBoundary による着地点への再遷移 → refresh」が並行して走り、
 * どれが最後に勝つかがコンパイルや応答の速さで変わっていた。
 * その結果、URL が `/` や `/login` のまま止まることがあった。
 *
 * ページ全体の遷移なら、新しいセッション Cookie を付けた1本の要求になり、
 * サーバーの 307 をブラウザがそのままたどるので、順序の競合が起きない。
 * 古いセッションで描画した RSC のキャッシュも残らない。
 * replace にするのは、戻るボタンでログイン画面やログアウト前の画面へ戻さないため。
 */
/** /password のメールリンク由来トークンを同一タブの再読込まで保持する sessionStorage のキー。 */
export const PASSWORD_TOKEN_KEY = 'nicomaru:password-token';

/**
 * パスワード設定の直後のログイン画面に入れておくメールアドレス（#783）。
 * URL に載せると履歴やリファラーに残るため、同一タブの sessionStorage で受け渡し、読んだら消す。
 */
export const LOGIN_EMAIL_KEY = 'nicomaru:login-email';

export function navigateAfterSessionChange(path: string): void {
  window.sessionStorage.removeItem(PASSWORD_TOKEN_KEY);
  window.location.replace(path);
}
