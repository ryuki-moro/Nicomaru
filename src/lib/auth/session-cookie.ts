import { SESSION } from '@/lib/constants';
import type { NextRequest, NextResponse } from 'next/server';

/** better-auth のセッションCookie。HTTPSでは __Secure- 付きの名前になる。 */
const SESSION_COOKIES = ['__Secure-better-auth.session_token', 'better-auth.session_token'];

/**
 * 画面やAPIを使うたびにセッションCookieの期限を延ばす（最後の操作から SESSION.ttlSeconds）。
 *
 * DB側の期限は better-auth が updateAge ごとに延ばすが、Server Component からは
 * Set-Cookie を返せないため、Cookie はログイン時の期限のまま切れてしまう。ここで同じ値を
 * 同じ属性で付け直す。値は検証しないので、無効なCookieを延ばしても認証は通らない。
 * ログイン・ログアウト（/api/auth/）は better-auth 自身が Cookie を書くので触らない。
 */
export function extendSessionCookie(request: NextRequest, response: NextResponse): void {
  if (request.nextUrl.pathname.startsWith('/api/auth/')) return;
  for (const name of SESSION_COOKIES) {
    const value = request.cookies.get(name)?.value;
    if (!value) continue;
    response.cookies.set(name, value, {
      httpOnly: true,
      secure: name.startsWith('__Secure-'),
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION.ttlSeconds,
    });
  }
}
