import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error 本番Workerの前段は型定義のない .mjs
import { frontDoor, hasSessionCookie } from '../../cloudflare/front-door.mjs';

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
