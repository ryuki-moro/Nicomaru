// 更新APIの同一Origin検査（#638）。
import { afterEach, describe, expect, it, vi } from 'vitest';

import { requireSameOrigin } from '@/lib/api/origin';
import { ApiError } from '@/lib/errors';

const APP = 'https://nicomaru.example';
const post = (origin?: string, url = `${APP}/api/cases`) =>
  new Request(url, { method: 'POST', headers: origin === undefined ? {} : { origin } });

const refused = (request: Request) => {
  const error = (() => {
    try {
      requireSameOrigin(request);
    } catch (e) {
      return e;
    }
  })();
  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).status).toBe(403);
};

afterEach(() => vi.unstubAllEnvs());

describe('requireSameOrigin', () => {
  it('公開URLと同じ Origin は通す', () => {
    vi.stubEnv('APP_BASE_URL', APP);
    expect(() => requireSameOrigin(post(APP))).not.toThrow();
  });

  it('公開URLが未設定ならリクエストのURLと比べる', () => {
    vi.stubEnv('APP_BASE_URL', undefined);
    expect(() =>
      requireSameOrigin(post('http://127.0.0.1:3104', 'http://127.0.0.1:3104/api/x')),
    ).not.toThrow();
    refused(post(APP, 'http://127.0.0.1:3104/api/x'));
  });

  it('Origin が無ければ断る', () => {
    vi.stubEnv('APP_BASE_URL', APP);
    refused(post());
  });

  it.each([
    'null',
    'not a url',
    `${APP}/`,
    `${APP}/api`,
    'https://user@nicomaru.example',
    'ftp://nicomaru.example',
    `${APP}, ${APP}`,
  ])('不正な形式の Origin %j は断る', (origin) => {
    vi.stubEnv('APP_BASE_URL', APP);
    refused(post(origin));
  });

  it.each(['https://evil.example', 'http://nicomaru.example', 'https://nicomaru.example:8443'])(
    '別の Origin %s は断る',
    (origin) => {
      vi.stubEnv('APP_BASE_URL', APP);
      refused(post(origin));
    },
  );

  it.each(['', 'not a url', 'ftp://nicomaru.example', 'https://user:pass@nicomaru.example'])(
    '公開URLの設定が不正 %j なら断る',
    (base) => {
      vi.stubEnv('APP_BASE_URL', base);
      refused(post(APP));
    },
  );
});
