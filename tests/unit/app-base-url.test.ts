import { afterEach, describe, expect, it, vi } from 'vitest';

import { appBaseUrl } from '@/lib/app-base-url';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('appBaseUrl', () => {
  it.each([
    ['https://app.example.test', 'https://app.example.test'],
    ['https://app.example.test/', 'https://app.example.test'],
    ['http://127.0.0.1:3105', 'http://127.0.0.1:3105'],
  ])('正常値 %s はオリジンにそろえて返す', (raw, expected) => {
    vi.stubEnv('APP_BASE_URL', raw);
    expect(appBaseUrl()).toBe(expected);
  });

  it.each([
    ['未設定', undefined],
    ['空文字', ''],
    ['URLでない', 'app.example.test'],
    ['http(s)以外', 'ftp://app.example.test'],
    ['資格情報つき', 'https://user:pass@app.example.test'],
    ['パスつき', 'https://app.example.test/app'],
  ])('%s なら localhost で代用せず、ログを出して例外にする', (_, raw) => {
    vi.stubEnv('APP_BASE_URL', raw);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => appBaseUrl()).toThrow('APP_BASE_URL');
    expect(log).toHaveBeenCalledWith('[config] APP_BASE_URL が未設定か不正です');
  });
});
