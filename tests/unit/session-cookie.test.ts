// セッションCookieの期限延長（#638）。
import { NextRequest, NextResponse } from 'next/server';
import { describe, expect, it } from 'vitest';

import { extendSessionCookie } from '@/lib/auth/session-cookie';
import { SESSION } from '@/lib/constants';

const SECURE = '__Secure-better-auth.session_token';
const PLAIN = 'better-auth.session_token';

const extend = (path: string, cookie?: string) => {
  const request = new NextRequest(`https://nicomaru.example${path}`, {
    headers: cookie ? { cookie } : {},
  });
  const response = NextResponse.next();
  extendSessionCookie(request, response);
  return response;
};

describe('extendSessionCookie', () => {
  it('/api/auth/ 配下では Cookie に触らない', () => {
    const response = extend('/api/auth/sign-out', `${SECURE}=abc`);
    expect(response.cookies.getAll()).toEqual([]);
  });

  it('セッションCookieが無ければ何も付けない', () => {
    expect(extend('/cases').cookies.getAll()).toEqual([]);
    expect(extend('/cases', 'other=1').cookies.getAll()).toEqual([]);
    expect(extend('/cases', `${PLAIN}=`).cookies.getAll()).toEqual([]);
  });

  it('__Secure- 付きは secure で、同じ値と期限・属性を付け直す', () => {
    const cookie = extend('/cases', `${SECURE}=abc`).cookies.get(SECURE);
    expect(cookie).toMatchObject({
      name: SECURE,
      value: 'abc',
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION.ttlSeconds,
    });
  });

  it('HTTP用の名前は secure を付けずに延ばす', () => {
    const response = extend('/api/cases', `${PLAIN}=xyz; other=1`);
    expect(response.cookies.getAll()).toHaveLength(1);
    expect(response.cookies.get(PLAIN)).toMatchObject({
      value: 'xyz',
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION.ttlSeconds,
    });
  });
});
