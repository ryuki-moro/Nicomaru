import { afterEach, describe, expect, it, vi } from 'vitest';

import { runScheduledJob, scheduled, scheduledJobs } from '../../cloudflare/scheduled-jobs';

const secret = 'local-test-secret';

afterEach(() => vi.restoreAllMocks());

describe('Cloudflare scheduled handler', () => {
  it('UTCのCronを定期処理一覧へ登録する', () => {
    expect(scheduledJobs['0 17 * * *']).toBe('/api/internal/rate-limit-cleanup');
    expect(scheduledJobs['10 17 * * *']).toBe('/api/internal/case-purge');
    expect(scheduledJobs['20 17 * * *']).toBe('/api/internal/audit-log-purge');
    expect(scheduledJobs['0 19 * * *']).toBe('/api/internal/monitoring');
  });

  it('共有シークレット付きPOSTをWorker自身の内部APIへ送る', async () => {
    const fetch = vi.fn(async (request: Request) => {
      expect(request.url).toBe('https://nicomaru/api/internal/monitoring');
      expect(request.method).toBe('POST');
      expect(request.headers.get('x-internal-cron-secret')).toBe(secret);
      return new Response(null, { status: 200 });
    });

    await runScheduledJob(
      { cron: '0 19 * * *' },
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
        { cron: '0 19 * * *' },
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
      { cron: '0 19 * * *' },
      { INTERNAL_CRON_SECRET: secret, WORKER_SELF_REFERENCE: { fetch } },
      { waitUntil },
    );

    expect(waitUntil).toHaveBeenCalledTimes(1);
    await expect(waitUntil.mock.calls[0][0]).resolves.toBeUndefined();
  });
});
