import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import { loginPathFor } from './login-path';
import { normalizeNext, REQUEST_PATH_HEADER } from './next';
import { resolveAppUser } from './session';
import { VENUE_SUSPENDED_NOTICE } from './venue-suspended';

/**
 * 未ログインの画面表示をログイン画面へ送る。開こうとしていた画面を ?next= に載せ、
 * ログイン後にそこへ戻す（4-2／6-5）。戻り先の形は normalizeNext で絞る。
 * 入口は戻り先で選ぶ（マイページは新郎新婦用、それ以外はスタッフ用。src/lib/auth/login-path.ts）。
 * 式場の停止で使えなくなったときは、ログイン画面で理由を案内する。
 */
export async function redirectToLogin(): Promise<never> {
  const next = normalizeNext((await headers()).get(REQUEST_PATH_HEADER));
  const resolved = await resolveAppUser();
  const params = new URLSearchParams();
  if (next) params.set('next', next);
  if (resolved.state === 'inactive' && resolved.reason === 'venue_suspended')
    params.set('notice', VENUE_SUSPENDED_NOTICE);
  const query = params.toString();
  const path = loginPathFor(next);
  redirect(query ? `${path}?${query}` : path);
}
