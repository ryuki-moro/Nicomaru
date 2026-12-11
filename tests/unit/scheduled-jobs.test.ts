import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { runScheduledJob, scheduled, scheduledJobs } from '../../cloudflare/scheduled-jobs';

const secret = 'local-test-secret';

afterEach(() => vi.restoreAllMocks());

describe('Cloudflare scheduled handler', () => {
  it('UTCのCronを定期処理一覧へ登録する', () => {
    expect(scheduledJobs['0 18 * * *']).toBe('/api/internal/usage-rollup');
    expect(scheduledJobs['*/10 * * * *']).toBe('/api/internal/monitoring');
  });

  it('wrangler.jsoncのCron Triggersと定期処理一覧が一致する', () => {
    const config = readFileSync(resolve(__dirname, '../../wrangler.jsonc'), 'utf8');
    const crons = config.match(/"crons":\s*\[([^\]]*)\]/)?.[1];
    expect(crons).toBeDefined();
    const listed = [...(crons ?? '').matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
    expect(listed).toEqual(Object.keys(scheduledJobs).sort());
  });

  it('日次集計のCronでは集計APIを呼ぶ', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 200 }));

    await runScheduledJob(
      { cron: '0 18 * * *' },
      { INTERNAL_CRON_SECRET: secret, WORKER_SELF_REFERENCE: { fetch } },
    );

    expect(fetch).toHaveBeenCalledTimes(1);
    expect((fetch.mock.calls[0] as unknown as [Request])[0].url).toBe(
      'https://nicomaru/api/internal/usage-rollup',
    );
  });

  it('共有シークレット付きPOSTをWorker自身の内部APIへ送る', async () => {
    const fetch = vi.fn(async (request: Request) => {
      expect(request.url).toBe('https://nicomaru/api/internal/monitoring');
      expect(request.method).toBe('POST');
      expect(request.headers.get('x-internal-cron-secret')).toBe(secret);
      return new Response(null, { status: 200 });
    });

    await runScheduledJob(
      { cron: '*/10 * * * *' },
      { INTERNAL_CRON_SECRET: secret, WORKER_SELF_REFERENCE: { fetch } },
    );

    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('未知のCronでは内部APIを呼ばない', async () => {
    const fetch = vi.fn();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await runScheduledJob(
      { cron: '*/5 * * * *' },
      { INTERNAL_CRON_SECRET: secret, WORKER_SELF_REFERENCE: { fetch } },
    );

    expect(fetch).not.toHaveBeenCalled();
  });

  it('失敗応答をエラーとして扱う', async () => {
    await expect(
      runScheduledJob(
        { cron: '*/10 * * * *' },
        {
          INTERNAL_CRON_SECRET: secret,
          WORKER_SELF_REFERENCE: { fetch: async () => new Response(null, { status: 500 }) },
        },
      ),
    ).rejects.toThrow('returned HTTP 500');
  });

  it('Cronイベントの処理をwaitUntilへ渡す', async () => {
    const waitUntil = vi.fn();
    const fetch = vi.fn(async () => new Response(null, { status: 200 }));

    scheduled(
      { cron: '*/10 * * * *' },
      { INTERNAL_CRON_SECRET: secret, WORKER_SELF_REFERENCE: { fetch } },
      { waitUntil },
    );

    expect(waitUntil).toHaveBeenCalledTimes(1);
    await expect(waitUntil.mock.calls[0][0]).resolves.toBeUndefined();
  });
});
