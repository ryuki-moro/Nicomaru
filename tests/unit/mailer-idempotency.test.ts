import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { sendMail } from '@/lib/notify/mailer';

const message = { to: 'to@example.test', subject: '件名', text: '本文' };
let headers: Headers | undefined;

beforeEach(() => {
  vi.stubEnv('GMAIL_USER', '');
  vi.stubEnv('GMAIL_APP_PASSWORD', '');
  vi.stubEnv('RESEND_API_KEY', 're_test');
  vi.stubEnv('RESEND_FROM', 'noreply@example.test');
  headers = undefined;
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    headers = new Headers(init.headers);
    return Response.json({ id: 'msg_1' });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Resend への送信', () => {
  it('冪等性キーを渡したときだけ Idempotency-Key を付ける', async () => {
    await sendMail(message, { idempotencyKey: 'notification:abc' });
    expect(headers?.get('idempotency-key')).toBe('notification:abc');
    await sendMail(message);
    expect(headers?.has('idempotency-key')).toBe(false);
  });
});
