import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { listCases, caseRow } = vi.hoisted(() => ({
  listCases: vi.fn(),
  caseRow: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({
  requirePageUser: async () => ({ id: 'couple-1', role: 'couple', displayName: '山田 太郎' }),
}));
vi.mock('@/lib/d1/runtime', () => ({ localDB: async () => ({}) }));
vi.mock('@/lib/d1/cases', () => ({ listCases, caseRow }));
vi.mock('@/components/ui/NoCaseNotice', () => ({
  NoCaseNotice: () => createElement('p', { 'data-no-case-notice': '' }),
}));

import CoupleCasePage from '@/app/(couple)/mypage/case/page';

describe('新郎新婦の挙式情報画面（#564）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('プランの項目名を「プラン種別」ではなく「プラン」で表示する', async () => {
    listCases.mockResolvedValue({ items: [{ id: 'case-1' }] });
    caseRow.mockResolvedValue({
      id: 'case-1',
      wedding_date: '2026-12-31',
      wedding_time: '11:00:00',
      guest_count: 60,
      plan_types: { name: 'スタンダードプラン' },
      couple_profiles: [
        { partner_role: 'groom', full_name: '山田 太郎' },
        { partner_role: 'bride', full_name: '山田 花子' },
      ],
      case_tasks: [],
    });

    const html = renderToStaticMarkup(await CoupleCasePage());

    expect(html).toContain('>プラン</dt>');
    expect(html).toContain('スタンダードプラン');
    expect(html).not.toContain('プラン種別');
  });
});
