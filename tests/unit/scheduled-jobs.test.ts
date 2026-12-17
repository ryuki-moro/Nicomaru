import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { runScheduledJob, scheduled, scheduledJobs } from '../../cloudflare/scheduled-jobs';

const secret = 'local-test-secret';

afterEach(() => vi.restoreAllMocks());

describe('Cloudflare scheduled handler', () => {
  it('UTCのCronを定期処理一覧へ登録する', () => {
    expect(scheduledJobs['0 18 * * *']).toEqual([
      '/api/internal/case-purge',
      '/api/internal/audit-log-purge',
      '/api/internal/rate-limit-cleanup',
      '/api/internal/usage-rollup',
      '/api/internal/risk-recalculate',
    ]);
    expect(scheduledJobs['0 23 * * *']).toEqual(['/api/internal/notifications-dispatch']);
    expect(scheduledJobs['*/10 * * * *']).toEqual([
      '/api/internal/monitoring',
      '/api/internal/ai-job-reclaim',
    ]);
  });

  it('wrangler.jsoncのCron Triggersと定期処理一覧が一致する', () => {
    const config = readFileSync(resolve(__dirname, '../../wrangler.jsonc'), 'utf8');
    const crons = config.match(/"crons":\s*\[([^\]]*)\]/)?.[1];
    expect(crons).toBeDefined();
    const listed = [...(crons ?? '').matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
    expect(listed).toEqual(Object.keys(scheduledJobs).sort());
  });

  it('深夜のCronでは削除・掃除のあとに日次集計とリスク再計算を順に呼ぶ', async () => {
    const fetch = vi.fn<(request: Request) => Promise<Response>>(
      async () => new Response(null, { status: 200 }),
    );
    vi.spyOn(console, 'info').mockImplementation(() => undefined);

    await runScheduledJob(
      { cron: '0 18 * * *' },
      { INTERNAL_CRON_SECRET: secret, WORKER_SELF_REFERENCE: { fetch } },
    );

    expect(fetch.mock.calls.map(([request]) => request.url)).toEqual([
      'https://nicomaru/api/internal/case-purge',
      'https://nicomaru/api/internal/audit-log-purge',
      'https://nicomaru/api/internal/rate-limit-cleanup',
      'https://nicomaru/api/internal/usage-rollup',
      'https://nicomaru/api/internal/risk-recalculate',
    ]);
  });

  it('朝のCronでは通知の生成・送信を呼ぶ', async () => {
    const fetch = vi.fn<(request: Request) => Promise<Response>>(
      async () => new Response(null, { status: 200 }),
    );
    vi.spyOn(console, 'info').mockImplementation(() => undefined);

    await runScheduledJob(
      { cron: '0 23 * * *' },
      { INTERNAL_CRON_SECRET: secret, WORKER_SELF_REFERENCE: { fetch } },
    );

    expect(fetch.mock.calls.map(([request]) => request.url)).toEqual([
      'https://nicomaru/api/internal/notifications-dispatch',
    ]);
  });

  it('同じCronの1つが失敗しても残りを呼び、最後に失敗として扱う', async () => {
    const fetch = vi.fn(
      async (request: Request) =>
        new Response(null, { status: request.url.endsWith('/case-purge') ? 500 : 200 }),
    );
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(
      runScheduledJob(
        { cron: '0 18 * * *' },
        { INTERNAL_CRON_SECRET: secret, WORKER_SELF_REFERENCE: { fetch } },
      ),
    ).rejects.toThrow('/api/internal/case-purge returned HTTP 500');
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it('10分ごとのCronでは監視とAIジョブの滞留回収を順に呼ぶ', async () => {
    const fetch = vi.fn<(request: Request) => Promise<Response>>(
      async () => new Response(null, { status: 200 }),
    );
    vi.spyOn(console, 'info').mockImplementation(() => undefined);

    await runScheduledJob(
      { cron: '*/10 * * * *' },
      { INTERNAL_CRON_SECRET: secret, WORKER_SELF_REFERENCE: { fetch } },
    );

    expect(fetch.mock.calls.map(([request]) => request.url)).toEqual([
      'https://nicomaru/api/internal/monitoring',
      'https://nicomaru/api/internal/ai-job-reclaim',
    ]);
  });

  it('共有シークレット付きPOSTをWorker自身の内部APIへ送る', async () => {
    const fetch = vi.fn(async (request: Request) => {
      expect(request.method).toBe('POST');
      expect(request.headers.get('x-internal-cron-secret')).toBe(secret);
      return new Response(null, { status: 200 });
    });
    vi.spyOn(console, 'info').mockImplementation(() => undefined);

    await runScheduledJob(
      { cron: '*/10 * * * *' },
      { INTERNAL_CRON_SECRET: secret, WORKER_SELF_REFERENCE: { fetch } },
    );

    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('同じCronの1つが失敗しても残りを呼び、最後に失敗として扱う', async () => {
    const fetch = vi.fn(
      async (request: Request) =>
        new Response(null, { status: request.url.endsWith('/monitoring') ? 500 : 200 }),
    );
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(
      runScheduledJob(
        { cron: '*/10 * * * *' },
        { INTERNAL_CRON_SECRET: secret, WORKER_SELF_REFERENCE: { fetch } },
      ),
    ).rejects.toThrow('/api/internal/monitoring returned HTTP 500');
    expect(fetch).toHaveBeenCalledTimes(2);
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
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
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
