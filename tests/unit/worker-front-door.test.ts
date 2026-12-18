import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error 本番Workerの前段は型定義のない .mjs
import { frontDoor, hasSessionCookie, publicPageMemory } from '../../cloudflare/front-door.mjs';

const BASE = 'https://nicomaru.example';
const get = (path: string, headers: Record<string, string> = {}, method = 'GET') =>
  new Request(BASE + path, { method, headers });
const envWith = (first: () => Promise<unknown>) => ({
  DB: { prepare: vi.fn(() => ({ first })) },
});
const okEnv = () => envWith(async () => ({ ok: 1 }));

describe('Workerの前段（#879）', () => {
  it('/favicon.ico はアイコンへ転送し、Next.js へ渡さない', async () => {
    const res = await frontDoor(get('/favicon.ico'), okEnv());
    expect(res?.status).toBe(301);
    expect(res?.headers.get('location')).toBe('/icons/icon.svg');
  });

  it('/api/health は D1 に SELECT 1 して {"ok":true} を返す', async () => {
    const env = okEnv();
    const res = await frontDoor(get('/api/health'), env);
    expect(env.DB.prepare).toHaveBeenCalledWith('SELECT 1 AS ok');
    expect(res?.status).toBe(200);
    expect(res?.headers.get('cache-control')).toBe('no-store');
    expect(await res?.json()).toEqual({ ok: true });
  });

  it('/api/health は D1 に届かないとき 503 と {"ok":false} を返す', async () => {
    const res = await frontDoor(
      get('/api/health'),
      envWith(async () => {
        throw new Error('D1 down');
      }),
    );
    expect(res?.status).toBe(503);
    expect(await res?.json()).toEqual({ ok: false });
  });

  it('/ はセッションCookieが無ければ /login へ転送する', async () => {
    const res = await frontDoor(get('/', { cookie: 'other=1' }), okEnv());
    expect(res?.status).toBe(307);
    expect(res?.headers.get('location')).toBe('/login');
  });

  it('/ はセッションCookieがあれば Next.js へ渡す（役割ごとの行き先が要る）', async () => {
    for (const name of ['__Secure-better-auth.session_token', 'better-auth.session_token']) {
      expect(await frontDoor(get('/', { cookie: `a=1; ${name}=abc.def` }), okEnv())).toBeNull();
    }
  });

  it('対象外の経路と GET・HEAD 以外は Next.js へ渡す', async () => {
    expect(await frontDoor(get('/login'), okEnv())).toBeNull();
    expect(await frontDoor(get('/api/health/x'), okEnv())).toBeNull();
    expect(await frontDoor(get('/', {}, 'POST'), okEnv())).toBeNull();
  });

  it('値が空のセッションCookieはログインしていないものとして扱う', () => {
    expect(hasSessionCookie('better-auth.session_token=')).toBe(false);
    expect(hasSessionCookie(null)).toBe(false);
    expect(hasSessionCookie('x-better-auth.session_token=1')).toBe(false);
    expect(hasSessionCookie('better-auth.session_token=v')).toBe(true);
  });
});

describe('ログイン前の画面を覚えて使い回す（#887）', () => {
  const html = (body = '<p>login</p>', headers: Record<string, string> = {}) =>
    new Response(body, { status: 200, headers: { 'content-type': 'text/html', ...headers } });
  const renderer = (make: () => Response = () => html()) => vi.fn(async () => make());

  it('未ログインの /login・/login/staff・/password は、2回目から Next.js を通さずに返す', async () => {
    for (const path of ['/login', '/login/staff', '/password', '/login?next=%2Fdashboard']) {
      const remember = publicPageMemory();
      const render = renderer();
      const first = await remember(get(path), render);
      const second = await remember(get(path), render);
      expect(render).toHaveBeenCalledTimes(1);
      expect(await first.text()).toBe('<p>login</p>');
      expect(second.status).toBe(200);
      expect(second.headers.get('content-type')).toBe('text/html');
      expect(await second.text()).toBe('<p>login</p>');
    }
  });

  it('クエリが違えば別の画面として覚える', async () => {
    const remember = publicPageMemory();
    const render = renderer();
    await remember(get('/login'), render);
    await remember(get('/login?reset=done'), render);
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('ログイン中・RSC・Next.js 向けヘッダー・HEAD・知らないクエリ・対象外の経路は覚えない', async () => {
    const requests = [
      get('/login', { cookie: 'better-auth.session_token=abc' }),
      get('/login', { rsc: '1' }),
      get('/login', { 'next-router-prefetch': '1' }),
      get('/login', {}, 'HEAD'),
      get('/password?token=secret'),
      get('/dashboard'),
    ];
    for (const request of requests) {
      const remember = publicPageMemory();
      const render = renderer();
      await remember(request, render);
      await remember(request.clone(), render);
      expect(render).toHaveBeenCalledTimes(2);
    }
  });

  it('200 以外・Set-Cookie 付き・HTML 以外の応答は覚えない', async () => {
    const responses = [
      () => new Response(null, { status: 307, headers: { location: '/mypage' } }),
      () => html('<p>x</p>', { 'set-cookie': 'a=1' }),
      () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
    ];
    for (const make of responses) {
      const remember = publicPageMemory();
      const render = renderer(make);
      await remember(get('/login'), render);
      await remember(get('/login'), render);
      expect(render).toHaveBeenCalledTimes(2);
    }
  });

  it('配信元（オリジン）が違えば別の画面として覚える', async () => {
    const remember = publicPageMemory();
    const render = renderer();
    await remember(new Request('https://a.example/login'), render);
    await remember(new Request('https://b.example/login'), render);
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('覚える数を超えたら古いものから忘れる', async () => {
    const remember = publicPageMemory(2);
    const render = renderer();
    for (const path of ['/login', '/login/staff', '/password', '/login']) {
      await remember(get(path), render);
    }
    expect(render).toHaveBeenCalledTimes(4);
  });
});
