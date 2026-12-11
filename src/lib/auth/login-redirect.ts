import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import { loginHrefFor } from './login-path';
import { normalizeNext, REQUEST_PATH_HEADER } from './next';

/**
 * 未ログインの画面表示をログイン画面へ送る。開こうとしていた画面を ?next= に載せ、
 * ログイン後にそこへ戻す（4-2／6-5）。戻り先の形は normalizeNext で絞る。
 * 入口は戻り先で選ぶ（マイページは新郎新婦用、それ以外はスタッフ用。src/lib/auth/login-path.ts）。
 */
export async function redirectToLogin(): Promise<never> {
  const next = normalizeNext((await headers()).get(REQUEST_PATH_HEADER));
  redirect(loginHrefFor(next));
}
