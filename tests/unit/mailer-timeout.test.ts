import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { sendMail } from '@/lib/notify/mailer';

// Resend が応答しないとき、時間切れで打ち切って送信失敗として返すことを確かめる（#644）。
describe('sendMail の Resend 時間切れ', () => {
  beforeEach(() => {
    vi.stubEnv('GMAIL_USER', '');
    vi.stubEnv('GMAIL_APP_PASSWORD', '');
    vi.stubEnv('RESEND_API_KEY', 're_test');
    vi.stubEnv('RESEND_FROM', 'noreply@example.com');
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const message = { to: 'user@example.com', subject: '件名', text: '本文' };

  it('fetch に時間切れの signal を渡す', async () => {
    const fetchMock = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(
      async () => new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await sendMail(message);

    expect(result).toEqual({ delivered: true, providerMessageId: 'msg_1' });
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('時間切れでも例外を投げず provider_error を返す', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      }),
    );

    await expect(sendMail(message)).resolves.toMatchObject({
      delivered: false,
      reason: 'provider_error',
    });
  });

  it('応答しない相手は上限時間で打ち切られる', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn(
          (_input: string, init?: RequestInit) =>
            new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
            }),
        ),
      );

      const pending = sendMail(message);
      await vi.advanceTimersByTimeAsync(10_000);

      await expect(pending).resolves.toMatchObject({ delivered: false, reason: 'provider_error' });
    } finally {
      vi.useRealTimers();
    }
  });
});
