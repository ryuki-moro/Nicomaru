import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ dispatch: vi.fn() }));
vi.mock('@/lib/d1/runtime', () => ({ localDB: async () => ({}) }));
vi.mock('@/lib/d1/notifications-dispatch', () => ({ dispatchNotificationsD1: m.dispatch }));
// 実行記録の保存は別テスト（internal-batch）の対象。ここでは失敗の扱いだけを見る。
vi.mock('@/lib/d1/batches', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/d1/batches')>()),
  runBatchD1: async (_db: unknown, _job: string, fn: () => Promise<unknown>) => fn(),
}));

import { POST } from '@/app/api/internal/notifications-dispatch/route';

const ok = {
  targetCount: 3,
  created: 1,
  sent: 1,
  failed: 0,
  exhausted: 0,
  generationFailed: false,
};
const call = () =>
  POST(
    new Request('https://app.example.test/api/internal/notifications-dispatch', {
      method: 'POST',
      headers: { 'x-internal-cron-secret': 'cron-secret' },
    }),
  );

beforeEach(() => {
  process.env.INTERNAL_CRON_SECRET = 'cron-secret';
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('通知ディスパッチの定期処理', () => {
  it('失敗がなければ成功を返す', async () => {
    m.dispatch.mockResolvedValue({ ...ok, detail: ok });
    const response = await call();
    expect(response.status).toBe(200);
  });

  it.each([
    ['送信失敗がある', { failed: 1 }],
    ['再試行の上限に達した', { exhausted: 1 }],
    ['生成に失敗した', { generationFailed: true }],
  ])('%s実行は成功として返さず、失敗として記録される', async (_name, patch) => {
    m.dispatch.mockResolvedValue({ ...ok, ...patch, detail: { ...ok, ...patch } });
    const response = await call();
    expect(response.status).toBe(500);
  });
});
