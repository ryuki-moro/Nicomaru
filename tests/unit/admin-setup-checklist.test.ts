import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const { adminSetupD1 } = vi.hoisted(() => ({ adminSetupD1: vi.fn() }));
vi.mock('@/lib/d1/runtime', () => ({ localDB: async () => ({}) }));
vi.mock('@/lib/d1/admin', () => ({ adminSetupD1 }));

import { AdminSetupChecklist } from '@/app/(staff)/dashboard/AdminSetupChecklist';

const admin = {
  id: 'admin-1',
  authUserId: 'auth-admin',
  role: 'admin' as const,
  venueId: 'venue-1',
  displayName: '式場 管理者',
  email: 'admin@example.test',
};
const ready = {
  templateCount: 1,
  planCount: 1,
  emptyPlanCount: 0,
  plannerCount: 0,
  invitedCount: 0,
  hallCount: 1,
  orphanCaseCount: 0,
};
const render = async (setup: Partial<typeof ready>) => {
  adminSetupD1.mockResolvedValue({ ...ready, ...setup });
  const element = await AdminSetupChecklist({ user: admin });
  return element ? renderToStaticMarkup(element) : '';
};

describe('式場の設定の残りのプランナー（#777）', () => {
  it('利用中も招待中もいなければ登録を促す', async () => {
    expect(await render({})).toContain('利用中のプランナーがいません');
  });

  it('招待中のプランナーがいれば登録を促さず、初回設定待ちだけを出す', async () => {
    const html = await render({ invitedCount: 1 });
    expect(html).not.toContain('利用中のプランナーがいません');
    expect(html).toContain('初回設定を待っているプランナーが1人います');
  });
});
