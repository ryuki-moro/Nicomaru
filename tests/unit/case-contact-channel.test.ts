import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const { history } = vi.hoisted(() => ({ history: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/lib/auth/session', () => ({
  requirePageUser: async () => ({ id: 'planner-1', role: 'planner' }),
}));
vi.mock('@/lib/d1/runtime', () => ({ localDB: async () => ({}) }));
vi.mock('@/lib/d1/notifications', () => ({ staffNotificationHistory: history }));

import { CaseEditForm } from '@/app/(staff)/cases/[caseId]/edit/CaseEditForm';
import { CaseForm } from '@/app/(staff)/cases/new/CaseForm';
import NotificationHistoryPage from '@/app/(staff)/notifications/page';
import { CONTACT_CHANNEL_LABEL } from '@/lib/constants';
import { caseCreateSchema, caseUpdateSchema } from '@/lib/validation';

// #730 選択肢が「メール」1つだけになった連絡手段欄を、案件登録・変更から外す。
describe('案件の連絡手段欄（#730）', () => {
  it('案件登録の画面に連絡手段の欄を出さない', () => {
    const html = renderToStaticMarkup(
      createElement(CaseForm, {
        plans: [{ id: 'plan-a', name: 'スタンダード', templates: [] }],
        halls: [],
        planners: null,
        today: '2026-12-15',
      }),
    );
    expect(html).toContain('id="contactEmail"');
    expect(html).not.toContain('連絡手段');
    expect(html).not.toContain('id="contactChannel"');
  });

  it('案件変更の画面に連絡手段の欄を出さない', () => {
    const html = renderToStaticMarkup(
      createElement(CaseEditForm, {
        caseId: 'case-1',
        caseCode: 'C-0001',
        detailHref: '/cases/case-1',
        initial: {
          weddingDate: '2999-04-01',
          weddingTime: '',
          groomName: '模擬 太郎',
          brideName: '模擬 花子',
          contactEmail: 'couple@example.test',
          primaryContact: 'bride',
          guestCount: '',
          planTypeId: 'plan-a',
          hallId: '',
          primaryPlannerId: '',
        },
        plans: [{ id: 'plan-a', name: 'スタンダード' }],
        halls: [],
        planners: null,
      }),
    );
    expect(html).toContain('id="contactEmail"');
    expect(html).not.toContain('連絡手段');
    expect(html).not.toContain('id="contactChannel"');
  });

  it('登録は連絡手段を送らなくてもメールで保存され、変更は送らなければ触らない', () => {
    const created = caseCreateSchema.parse({
      weddingDate: '2999-04-01',
      groomName: '模擬 太郎',
      brideName: '模擬 花子',
      contactEmail: 'couple@example.test',
      primaryContact: 'bride',
      planTypeId: '3a8a3b0e-93c4-4c2c-9b8e-6a5d9f1a2b3c',
    });
    expect(created.contactChannel).toBe('email');

    const updated = caseUpdateSchema.parse({ groomName: '模擬 次郎' });
    expect('contactChannel' in updated).toBe(false);
  });

  it('過去にLINEで登録された案件の通知ログは公式LINEのまま表示できる', async () => {
    history.mockResolvedValue([
      {
        id: 'n1',
        case_id: 'case-1',
        channel: 'line',
        notification_type: 'info',
        title: '旧LINE通知',
        status: 'sent',
        sent_at: '2026-10-01T00:00:00Z',
        created_at: '2026-10-01T00:00:00Z',
        wedding_cases: { case_code: 'C-0001' },
        notification_logs: [{ provider: 'line', status: 'success', attempt_no: 1 }],
      },
    ]);
    expect(CONTACT_CHANNEL_LABEL.line).toBe('公式LINE');
    const html = renderToStaticMarkup(
      await NotificationHistoryPage({ searchParams: Promise.resolve({}) }),
    );
    expect(html).toContain('旧LINE通知');
    expect(html).toContain('公式LINE');
  });
});
