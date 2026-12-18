import { readdirSync } from 'node:fs';

import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { middleware } from '@/middleware';

afterEach(() => vi.unstubAllEnvs());

describe('Cloudflare本番のD1（NICOMARU_DB=d1）', () => {
  beforeEach(() => {
    vi.stubEnv('NICOMARU_DB', 'd1');
    vi.stubEnv('APP_BASE_URL', 'https://nicomaru.example.test');
  });

  it('ループバック以外のHostでも移行済みの画面へ進める', async () => {
    const response = await middleware(new NextRequest('https://nicomaru.example.test/cases'));
    expect(response.status).toBe(200);
  });

  it('ローカル受信箱は存在しない扱いにする', async () => {
    for (const path of ['/dev/mailbox', '/api/dev/mailbox']) {
      const response = await middleware(new NextRequest(`https://nicomaru.example.test${path}`));
      expect(response.status).toBe(404);
    }
  });

  it('未移行の機能は503で遮断し、対象外として扱う', async () => {
    // /venues は Wave2 で D1 化したため、未移行の例は /meetings (打ち合わせ) に差し替える
    const response = await middleware(
      new NextRequest('https://nicomaru.example.test/api/meetings'),
    );
    expect(response.status).toBe(503);
  });

  it('存在しない画面のURLは404画面に書き換え、JSONの503にしない', async () => {
    for (const path of ['/nonexistent-page', '/meetings']) {
      const response = await middleware(new NextRequest(`https://nicomaru.example.test${path}`));
      expect(response.status, path).toBe(200);
      expect(response.headers.get('x-middleware-rewrite'), path).toMatch(/\/_not-found$/);
    }
  });

  it('src/app にある全ての画面・APIを対象外として遮断しない', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    const paths = readdirSync('src/app', { recursive: true, encoding: 'utf8' })
      .filter((f) => /(^|[\\/])(route\.ts|page\.tsx)$/.test(f))
      .map(
        (f) =>
          '/' +
          f
            .replace(/\\/g, '/')
            .replace(/(^|\/)(route\.ts|page\.tsx)$/, '')
            .split('/')
            .filter((s) => s && !/^\(.+\)$/.test(s))
            .map((s) => (/^\[.+\]$/.test(s) ? id : s))
            .join('/'),
      );
    const blocked = [];
    for (const path of paths) {
      const response = await middleware(new NextRequest(`https://nicomaru.example.test${path}`));
      if (response.status === 503) blocked.push(path);
    }
    expect(paths.length).toBeGreaterThan(50);
    expect(blocked).toEqual([]);
  });

  it('Wave2で移行した管理系画面へ進める', async () => {
    for (const path of ['/venues', '/templates', '/plan-types', '/system']) {
      const response = await middleware(new NextRequest(`https://nicomaru.example.test${path}`));
      expect(response.status).toBe(200);
    }
  });

  it('チャットの画面とAPIは遮断しない', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    const paths = [
      `/cases/${id}/chat`,
      `/cases/${id}/ai`,
      '/chats',
      '/mypage/chat',
      `/api/cases/${id}/messages`,
      `/api/cases/${id}/messages/read`,
      `/api/cases/${id}/messages/ticket`,
      `/api/messages/${id}`,
    ];
    for (const path of paths) {
      const response = await middleware(new NextRequest(`https://nicomaru.example.test${path}`));
      expect(response.status, path).toBe(200);
      expect(response.headers.get('x-middleware-rewrite'), path).toBeNull();
    }
    const other = await middleware(
      new NextRequest(`https://nicomaru.example.test/cases/${id}/chatx`),
    );
    expect(other.headers.get('x-middleware-rewrite')).toMatch(/\/_not-found$/);
  });

  it('開こうとした画面のパスとクエリを画面へ渡し、利用者が送った同名ヘッダーは上書きする', async () => {
    const response = await middleware(
      new NextRequest('https://nicomaru.example.test/cases?tab=done', {
        headers: { 'x-nicomaru-request-path': '//evil.example' },
      }),
    );
    expect(response.headers.get('x-middleware-request-x-nicomaru-request-path')).toBe(
      '/cases?tab=done',
    );
  });

  it('セッションCookieがあれば同じ値・属性のまま期限を延ばす', async () => {
    // 署名は base64 なので、エンコード済みの '+' '/' '=' が値に含まれる
    const raw = 'token.sig%2Babc%2Fdef%3D';
    const response = await middleware(
      new NextRequest('https://nicomaru.example.test/cases', {
        headers: { cookie: `__Secure-better-auth.session_token=${raw}; other=1` },
      }),
    );
    const cookies = response.headers.getSetCookie();
    expect(cookies).toHaveLength(1);
    const cookie = cookies[0]!;
    expect(cookie.startsWith(`__Secure-better-auth.session_token=${raw};`)).toBe(true);
    expect(cookie).toMatch(/Max-Age=3600/i);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).toMatch(/Path=\//i);
  });

  it('セッションCookieが無い要求とログイン・ログアウトのAPIではCookieを書かない', async () => {
    const anonymous = await middleware(new NextRequest('https://nicomaru.example.test/cases'));
    expect(anonymous.headers.getSetCookie()).toEqual([]);
    const signOut = await middleware(
      new NextRequest('https://nicomaru.example.test/api/auth/sign-out', {
        method: 'POST',
        headers: { cookie: '__Secure-better-auth.session_token=token.sig' },
      }),
    );
    expect(signOut.headers.getSetCookie()).toEqual([]);
  });

  it('APP_BASE_URL未設定では処理しない', async () => {
    vi.stubEnv('APP_BASE_URL', undefined);
    const response = await middleware(new NextRequest('https://nicomaru.example.test/cases'));
    expect(response.status).toBe(500);
  });

  it('LINE連携のAPIは410を返す', async () => {
    const response = await middleware(
      new NextRequest('https://nicomaru.example.test/api/line/webhook'),
    );
    expect(response.status).toBe(410);
  });
});

describe('ローカル検証のD1（NICOMARU_DB=d1-local）', () => {
  it('ループバック以外のHostを拒否する', async () => {
    vi.stubEnv('NICOMARU_DB', 'd1-local');
    vi.stubEnv('APP_BASE_URL', 'http://127.0.0.1:3104');
    const response = await middleware(new NextRequest('https://nicomaru.example.test/cases'));
    expect(response.status).toBe(403);
  });
  it.each([
    ['http://127.0.0.1:3104', 200],
    ['http://127.0.0.1:3105', 200],
    ['http://127.0.0.1:3115', 200],
    ['http://127.0.0.1:3199', 200],
    ['http://127.0.0.1:3000', 403],
    ['http://127.0.0.1:3103', 403],
    ['http://127.0.0.1:3200', 403],
    ['http://127.0.0.1:31150', 403],
  ])('待受先 %s を dev:d1・demo のものだけに限る', async (origin, status) => {
    vi.stubEnv('NICOMARU_DB', 'd1-local');
    vi.stubEnv('APP_BASE_URL', origin);
    const response = await middleware(
      new NextRequest(`${origin}/cases`, { headers: { host: new URL(origin).host } }),
    );
    expect(response.status).toBe(status);
  });

  it.each([
    ['http://127.0.0.1:3105', '127.0.0.1:3104', '/cases'],
    ['http://127.0.0.1:3115', '127.0.0.1:3105', '/api/auth/demo-login'],
  ])('APP_BASE_URLが %s のとき、異なるポート %s への要求を拒否する', async (origin, host, path) => {
    vi.stubEnv('NICOMARU_DB', 'd1-local');
    vi.stubEnv('APP_BASE_URL', origin);
    const response = await middleware(
      new NextRequest(`http://${host}${path}`, { headers: { host } }),
    );
    expect(response.status).toBe(403);
  });
});
