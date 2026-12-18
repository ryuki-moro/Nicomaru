import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { dashboard, listChatThreads } = vi.hoisted(() => ({
  dashboard: vi.fn(),
  listChatThreads: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({
  requirePageUser: async () => ({ id: 'planner-1', role: 'planner', displayName: '佐藤 花子' }),
}));
vi.mock('@/lib/d1/runtime', () => ({ localDB: async () => ({}) }));
vi.mock('@/lib/d1/dashboard', () => ({ dashboard }));
vi.mock('@/lib/d1/messages', () => ({ listChatThreads }));
vi.mock('@/app/(staff)/dashboard/TodayWork', () => ({
  TodayWork: () => createElement('div'),
}));

import PlannerDashboardPage from '@/app/(staff)/dashboard/page';

const thread = (unread: number) => ({ unread });

describe('ダッシュボードのチャット未読（#878）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dashboard.mockResolvedValue({
      caseCount: 3,
      unsubmittedCount: 0,
      pendingReviewCount: 0,
      followUpCount: 0,
      pendingReviews: [],
      dueTasks: [],
      followUps: [],
    });
  });

  it('案件ごとの未読を合わせた件数を出し、チャット一覧へ移れる', async () => {
    listChatThreads.mockResolvedValue([thread(2), thread(0), thread(3)]);

    const html = renderToStaticMarkup(await PlannerDashboardPage());

    expect(html).toMatch(/未読のチャット<\/p><p[^>]*><span[^>]*>5<\/span>/);
    expect(html).toContain('href="/chats"');
  });
});
