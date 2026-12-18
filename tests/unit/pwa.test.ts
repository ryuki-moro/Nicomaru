import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

import { describe, expect, it, vi } from 'vitest';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';

import { config } from '@/middleware';
import { installGuideKind } from '@/lib/install-guide';

describe('ホーム画面追加の案内条件', () => {
  const safari = 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1';
  const chrome =
    'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36';
  const check = (userAgent: string, overrides = {}) =>
    installGuideKind({ userAgent, standalone: false, dismissed: false, ...overrides });
  it('iOS Safari と Android Chrome に案内する', () => {
    expect(check(safari)).toBe('ios');
    expect(check(chrome)).toBe('android');
    expect(
      check('Mozilla/5.0 (Macintosh) Version/18.0 Safari/605.1.15', { maxTouchPoints: 5 }),
    ).toBe('ios');
  });
  it('追加済み、閉じた状態、LINE 内ブラウザには表示しない', () => {
    for (const userAgent of [safari, chrome]) {
      expect(check(userAgent, { standalone: true })).toBeNull();
      expect(check(userAgent, { dismissed: true })).toBeNull();
      expect(check(userAgent + ' Line/14.0')).toBeNull();
    }
  });
  it('他のブラウザと Android WebView に Safari/Chrome の手順を出さない', () => {
    expect(check(safari + ' CriOS/130.0')).toBeNull();
    expect(check(chrome + ' EdgA/130.0')).toBeNull();
    expect(check(chrome + ' SamsungBrowser/27.0')).toBeNull();
    expect(check(chrome.replace('Android 14)', 'Android 14; wv)'))).toBeNull();
    expect(check('Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36')).toBeNull();
  });
});

describe('PWAは機微データをオフライン保存しない', () => {
  it('manifestのアイコンに実際の192/512px PNGがあり、maskableとAppleアイコンも揃う', () => {
    const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
    expect(manifest).toMatchObject({ id: '/', scope: '/', start_url: '/', display: 'standalone' });
    for (const size of [192, 512]) {
      const icon = manifest.icons.find(
        (entry: { sizes: string; purpose: string }) =>
          entry.sizes === size + 'x' + size && entry.purpose === 'any',
      );
      expect(icon).toBeDefined();
      const png = readFileSync('public' + icon.src);
      expect(png.toString('hex', 0, 8)).toBe('89504e470d0a1a0a');
      expect(png.readUInt32BE(16)).toBe(size);
      expect(png.readUInt32BE(20)).toBe(size);
    }
    expect(manifest.icons.some((icon: { purpose: string }) => icon.purpose === 'maskable')).toBe(
      true,
    );
    const apple = readFileSync('public/icons/apple-touch-icon.png');
    expect(apple.readUInt32BE(16)).toBe(180);
  });

  describe('Service Worker', () => {
    const origin = 'https://nicomaru.example';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    type Listener = (event: any) => void;

    /**
     * responses を順に返す SW を読み込む。fetchMs を渡すと、要求1回ごとに
     * SW から見た時計（Date.now）をその分だけ進める（待ち時間も時計に足す）。
     */
    function loadServiceWorker(responses: Response[], fetchMs = 0) {
      const listeners = new Map<string, Listener>();
      const claim = vi.fn().mockResolvedValue(undefined);
      const skipWaiting = vi.fn();
      let now = 0;
      const fetch = vi.fn(async () => {
        now += fetchMs;
        return responses.shift() ?? new Response('ok');
      });
      const caches = { open: vi.fn(), match: vi.fn() };
      runInNewContext(readFileSync('public/sw.js', 'utf8'), {
        self: {
          addEventListener: (type: string, callback: Listener) => listeners.set(type, callback),
          skipWaiting,
          clients: { claim },
          location: { origin },
        },
        fetch,
        caches,
        URL,
        Date: { now: () => now },
        setTimeout: (resolve: () => void, ms: number) => {
          now += ms;
          setTimeout(resolve, 0);
        },
      });
      /** fetch イベントを送り、SW が応答を引き受けたら（respondWith）その応答を返す */
      async function dispatch(request: Request) {
        let responded: Promise<Response> | undefined;
        listeners.get('fetch')!({
          request,
          respondWith: (promise: Promise<Response>) => {
            responded = promise;
          },
        });
        return responded && (await responded);
      }
      return { listeners, claim, skipWaiting, fetch, caches, dispatch };
    }

    const cpuLimit = () =>
      new Response('error code: 1102', {
        status: 503,
        headers: { 'content-type': 'text/plain' },
      });

    it('install/activate で待たずに切り替わる', async () => {
      const { listeners, claim, skipWaiting } = loadServiceWorker([]);
      expect([...listeners.keys()].sort()).toEqual(['activate', 'fetch', 'install']);
      listeners.get('install')!({ waitUntil: vi.fn() });
      let activation: Promise<void> | undefined;
      listeners.get('activate')!({
        waitUntil: (promise: Promise<void>) => {
          activation = promise;
        },
      });
      await activation;
      expect(skipWaiting).toHaveBeenCalledOnce();
      expect(claim).toHaveBeenCalledOnce();
    });

    // ブラウザーに返る Cloudflare のエラー画面（2026-12-18 に本番で受け取った HTML の該当部分）
    const cpuLimitPage = () =>
      new Response(
        '<!DOCTYPE html><title>Worker exceeded resource limits | Cloudflare</title>' +
          '<h1><span class="cf-error-type">Error</span> <span class="cf-error-code">1102</span></h1>',
        { status: 503, headers: { 'content-type': 'text/html; charset=UTF-8' } },
      );

    it('同じ配信元の GET が 1102 で失敗したら、最大3回まで送り直す', async () => {
      const sw = loadServiceWorker([cpuLimit(), new Response('page')]);
      const response = await sw.dispatch(new Request(origin + '/mypage'));
      expect(await response!.text()).toBe('page');
      expect(sw.fetch).toHaveBeenCalledTimes(2);

      const stubborn = loadServiceWorker([
        cpuLimit(),
        cpuLimit(),
        cpuLimit(),
        cpuLimit(),
        new Response('x'),
      ]);
      const last = await stubborn.dispatch(new Request(origin + '/mypage'));
      expect(last!.status).toBe(503);
      expect(await last!.text()).toBe('error code: 1102');
      expect(stubborn.fetch).toHaveBeenCalledTimes(4);
    });

    it('最初の要求から5秒を過ぎたら送り直さず、1102 をそのまま返す', async () => {
      // 止められている間は1回の失敗に数秒かかる（本番で最大約23秒待たされた）
      const sw = loadServiceWorker(
        [cpuLimitPage(), cpuLimitPage(), cpuLimitPage(), new Response('page')],
        2000,
      );
      const response = await sw.dispatch(new Request(origin + '/dashboard'));
      expect(response!.status).toBe(503);
      // 2秒で失敗→0.3秒待って送り直し、4.3秒で失敗。次は0.8秒待つと5.1秒になるので送らない
      expect(sw.fetch).toHaveBeenCalledTimes(2);
    });

    it('ブラウザー向けの HTML の 1102 エラー画面でも送り直す', async () => {
      const sw = loadServiceWorker([cpuLimitPage(), cpuLimitPage(), new Response('page')]);
      const response = await sw.dispatch(new Request(origin + '/dashboard'));
      expect(await response!.text()).toBe('page');
      expect(sw.fetch).toHaveBeenCalledTimes(3);
    });

    it('1102 以外のエラーや成功は1回で返す', async () => {
      for (const first of [
        new Response('maintenance', { status: 503 }),
        new Response('boom', { status: 500 }),
        new Response('ok'),
      ]) {
        const sw = loadServiceWorker([first]);
        const response = await sw.dispatch(new Request(origin + '/api/health'));
        expect(response!.status).toBe(first.status);
        expect(sw.fetch).toHaveBeenCalledOnce();
      }
    });

    it('GET 以外・別の配信元・静的ファイルは横取りしない', async () => {
      const sw = loadServiceWorker([cpuLimit()]);
      for (const request of [
        new Request(origin + '/api/tasks', { method: 'POST', body: '{}' }),
        new Request(origin + '/login', { method: 'HEAD' }),
        new Request('https://r2.example/signed-download?token=x'),
        new Request(origin + '/_next/static/chunks/app.js'),
        new Request(origin + '/icons/icon.svg'),
      ]) {
        expect(await sw.dispatch(request)).toBeUndefined();
      }
      expect(sw.fetch).not.toHaveBeenCalled();
    });

    it('応答をキャッシュに保存しない', async () => {
      const sw = loadServiceWorker([cpuLimit(), new Response('page')]);
      await sw.dispatch(new Request(origin + '/mypage'));
      expect(sw.caches.open).not.toHaveBeenCalled();
      expect(sw.caches.match).not.toHaveBeenCalled();
      expect(readFileSync('public/sw.js', 'utf8')).not.toMatch(/caches\.|cache\.put/);
    });
  });

  it('SW/manifest/iconsは認証middlewareの対象外、アプリ/APIは対象内', () => {
    for (const url of [
      '/sw.js',
      '/manifest.webmanifest',
      '/icons/icon-192.png',
      '/icons/icon.svg',
    ]) {
      expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })).toBe(false);
    }
    for (const url of ['/mypage', '/api/venues', '/register/private-token']) {
      expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })).toBe(true);
    }
  });
});
