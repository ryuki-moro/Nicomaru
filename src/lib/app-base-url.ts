/**
 * アプリの公開URL（表12-2 APP_BASE_URL）を読む。招待・通知・パスワード設定のリンクと、
 * better-auth へ渡す内部リクエストの基点に使う。
 *
 * 末尾の / を除いた http(s) のオリジンだけを受け付ける。未設定・不正なら、localhost や
 * リクエストのURLで黙って代用せず、ログを出して例外にする（誤ったリンクをメールで配らない）。
 */
export function appBaseUrl(): string {
  const raw = process.env.APP_BASE_URL;
  const url = raw && URL.canParse(raw) ? new URL(raw) : null;
  if (
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    console.error('[config] APP_BASE_URL が未設定か不正です');
    throw new Error('APP_BASE_URL が未設定か不正です');
  }
  return url.origin;
}
