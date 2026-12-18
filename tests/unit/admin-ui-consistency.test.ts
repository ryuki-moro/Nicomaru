import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const {
  getAppUser,
  requirePageUser,
  dashboard,
  venueOverviewD1,
  listVenuesAdmin,
  listSystemAlerts,
  listBatchRuns,
} = vi.hoisted(() => ({
  getAppUser: vi.fn(),
  requirePageUser: vi.fn(),
  dashboard: vi.fn(),
  venueOverviewD1: vi.fn(),
  listVenuesAdmin: vi.fn(),
  listSystemAlerts: vi.fn(),
  listBatchRuns: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({ getAppUser, requirePageUser }));
vi.mock('@/lib/d1/runtime', () => ({ localDB: async () => ({}) }));
vi.mock('@/lib/d1/dashboard', () => ({ dashboard }));
vi.mock('@/lib/d1/messages', () => ({ listChatThreads: async () => [] }));
vi.mock('@/lib/d1/admin', () => ({ venueOverviewD1, listVenuesAdmin }));
vi.mock('@/lib/d1/monitoring', () => ({ listSystemAlerts }));
vi.mock('@/lib/d1/batches', () => ({ listBatchRuns }));
vi.mock('@/app/(staff)/dashboard/AdminSetupChecklist', () => ({
  AdminSetupChecklist: () => null,
}));
vi.mock('@/app/(staff)/dashboard/PostWeddingNotice', () => ({
  PostWeddingNotice: () => null,
}));

import PlannerDashboardPage from '@/app/(staff)/dashboard/page';
import { SystemDashboard } from '@/app/(staff)/dashboard/SystemDashboard';
import VenueListPage from '@/app/(staff)/venues/page';
import { PlanSetupTabs } from '@/components/layout/PlanSetupTabs';

const systemAdmin = {
  id: 'sys-1',
  authUserId: 'auth-sys',
  role: 'system_admin' as const,
  venueId: null,
  displayName: '運営 担当',
  email: 'sys@example.test',
};

describe('管理者画面の見出し・文言・式場一覧（#455）', () => {
  it('SystemDashboard は .page-title と text-body を使う', async () => {
    venueOverviewD1.mockResolvedValue([]);
    listSystemAlerts.mockResolvedValue([]);
    listBatchRuns.mockResolvedValue([]);

    const html = renderToStaticMarkup(await SystemDashboard({ user: systemAdmin }));

    expect(html).toContain('<h1 class="page-title">ダッシュボード</h1>');
    expect(html).not.toContain('<h1 class="section-head">');
    expect(html).toMatch(/<p class="mt-1 text-body text-text-secondary">全式場の利用状況/);
    expect(html).toContain('card mt-2 text-body text-text-muted">対応が必要なことはありません。');
  });

  it('初回設定待ちの職員が0人なら再送の注意を出さず、1人以上なら出す（#782）', async () => {
    const venue = {
      id: 'v1',
      code: 'V1',
      name: '式場1',
      active: true,
      activeCaseCount: 0,
      adminCount: 1,
      plannerCount: 1,
      invitedCount: 0,
      invitedAdminCount: 0,
      planCount: 1,
      emptyPlanCount: 0,
    };
    listSystemAlerts.mockResolvedValue([]);
    listBatchRuns.mockResolvedValue([]);
    const note = '案内メールの再送が必要な場合があります';

    venueOverviewD1.mockResolvedValue([venue]);
    expect(renderToStaticMarkup(await SystemDashboard({ user: systemAdmin }))).not.toContain(note);

    venueOverviewD1.mockResolvedValue([{ ...venue, invitedCount: 1 }]);
    expect(renderToStaticMarkup(await SystemDashboard({ user: systemAdmin }))).toContain(note);
  });

  it('PlanSetupTabs は .page-title・text-body と min-h-[44px] のタブを使う', () => {
    const html = renderToStaticMarkup(createElement(PlanSetupTabs, { current: '/plan-types' }));

    expect(html).toContain('<h1 class="page-title">プランとやること</h1>');
    expect(html).toContain('<p class="text-body text-text-secondary">');
    expect(html).not.toContain('text-caption');
    expect(html.match(/min-h-\[44px\]/g)).toHaveLength(2);
    expect(html).toContain('href="/plan-types"');
    expect(html).toContain('aria-current="page"');
  });

  it('ダッシュボードの冒頭文言は admin で自式場全体、planner で担当状況を示す', async () => {
    dashboard.mockResolvedValue({
      caseCount: 5,
      unsubmittedCount: 1,
      pendingReviewCount: 2,
      highRiskCount: 0,
      followUpCount: 0,
      pendingReviews: [],
      dueTasks: [],
      followUps: [],
    });

    requirePageUser.mockResolvedValueOnce({
      id: 'admin-1',
      authUserId: 'auth-admin',
      role: 'admin',
      venueId: 'v1',
      displayName: '高橋 健一',
      email: 'admin@example.test',
    });
    const adminHtml = renderToStaticMarkup(await PlannerDashboardPage());
    expect(adminHtml).toContain('式場全体の状況です。');
    expect(adminHtml).not.toContain('担当状況です。');

    requirePageUser.mockResolvedValueOnce({
      id: 'planner-1',
      authUserId: 'auth-planner',
      role: 'planner',
      venueId: 'v1',
      displayName: '佐藤 花子',
      email: 'planner@example.test',
    });
    const plannerHtml = renderToStaticMarkup(await PlannerDashboardPage());
    expect(plannerHtml).toContain('佐藤 花子 さんの担当状況です。');
  });

  it('式場一覧（/venues）は式場名を先頭列・リンクとし、コードを補足に置き .table-stack を使う', async () => {
    getAppUser.mockResolvedValue(systemAdmin);
    listVenuesAdmin.mockResolvedValue({
      rows: [
        {
          id: 'v1',
          name: 'サンプル式場',
          code: 'BRIDAL01',
          contact_email: 'info@example.test',
          active: true,
          created_at: '2026-04-01T00:00:00Z',
          admins: ['高橋 健一'],
        },
      ],
      hasNext: false,
    });

    const html = renderToStaticMarkup(await VenueListPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain('<table class="table table-stack">');
    expect(html).toContain(
      '<thead><tr><th scope="col">式場名</th><th scope="col">管理者</th><th scope="col">登録日</th><th scope="col">状態</th></tr></thead>',
    );
    expect(html).not.toContain('<th scope="col">式場コード</th>');
    expect(html).toMatch(
      /<td><a class="table-link" href="\/venues\/v1">サンプル式場<\/a><span[^>]*>BRIDAL01<\/span><\/td>/,
    );
    expect(html).toContain('data-label="管理者"');
    expect(html).toContain('data-label="登録日"');
    expect(html).toContain('class="stack-end"');
  });
});
