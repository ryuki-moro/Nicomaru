import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requirePageUser: vi.fn(),
  listCases: vi.fn(),
  caseRow: vi.fn(),
  unreadCounts: vi.fn(),
  loadCaseTour: vi.fn(),
  loadCaseHallSize: vi.fn(),
  hasOfferedSeatingLayout: vi.fn(),
  loadReturnedRequests: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({
  requirePageUser: mocks.requirePageUser,
}));
vi.mock('@/lib/d1/runtime', () => ({
  localDB: async () => ({}),
}));
vi.mock('@/lib/d1/cases', () => ({
  listCases: mocks.listCases,
  caseRow: mocks.caseRow,
}));
vi.mock('@/lib/d1/messages', () => ({
  unreadCounts: mocks.unreadCounts,
}));
vi.mock('@/lib/d1/panoramas', () => ({
  loadCaseTour: mocks.loadCaseTour,
}));
vi.mock('@/lib/d1/halls', () => ({
  loadCaseHallSize: mocks.loadCaseHallSize,
}));
vi.mock('@/lib/d1/seating', () => ({
  hasOfferedSeatingLayout: mocks.hasOfferedSeatingLayout,
}));
vi.mock('@/lib/d1/returned-requests', () => ({
  loadReturnedRequests: mocks.loadReturnedRequests,
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) =>
    createElement('a', { href }, children),
}));

import { AiChat } from '@/app/(couple)/mypage/ai/AiChat';
import MyPage from '@/app/(couple)/mypage/page';
import type { AiMessage } from '@/lib/d1/ai-conversations';

describe('新郎新婦マイページとAI会話画面のUI（#885）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageUser.mockResolvedValue({
      id: 'couple-1',
      role: 'couple',
      displayName: '山田 太郎',
    });
    mocks.listCases.mockResolvedValue({ items: [{ id: 'case-1' }] });
    mocks.caseRow.mockResolvedValue({
      id: 'case-1',
      wedding_date: '2030-02-01',
      couple_profiles: [],
      case_tasks: [],
    });
    mocks.unreadCounts.mockResolvedValue({ 'case-1': 0 });
    mocks.loadCaseTour.mockResolvedValue(null);
    mocks.loadCaseHallSize.mockResolvedValue(null);
    mocks.hasOfferedSeatingLayout.mockResolvedValue(false);
    mocks.loadReturnedRequests.mockResolvedValue([]);
  });

  it('マイページの「そのほかのメニュー」から「AIに質問」と「よくある質問」を開ける', async () => {
    const html = renderToStaticMarkup(await MyPage());

    expect(html).toContain('href="/mypage/ai"');
    expect(html).toContain('AIに質問');
    expect(html).toContain('href="/mypage/faq"');
    expect(html).toContain('よくある質問');
  });

  it('AI会話画面で話者ラベル・配色・出典・引き継ぎ導線・文字数表示を描画する', () => {
    const messages: AiMessage[] = [
      {
        id: 'm1',
        conversation_id: 'c1',
        role: 'couple',
        body: '駐車場は使えますか？',
        sources: null,
        created_at: '2026-12-18T00:00:00Z',
        handoff: null,
      },
      {
        id: 'm2',
        conversation_id: 'c1',
        role: 'ai',
        body: '無料でご利用いただけます。',
        sources: [{ kind: 'knowledge', title: '駐車場のご案内', knowledgeId: 'k1' }],
        created_at: '2026-12-18T00:00:01Z',
        handoff: null,
      },
      {
        id: 'm3',
        conversation_id: 'c1',
        role: 'couple',
        body: '花火はできますか？',
        sources: null,
        created_at: '2026-12-18T00:01:00Z',
        handoff: null,
      },
      {
        id: 'm4',
        conversation_id: 'c1',
        role: 'ai',
        body: '担当者に確認します。',
        sources: null,
        created_at: '2026-12-18T00:01:01Z',
        handoff: 'sendable',
      },
      {
        id: 'm5',
        conversation_id: 'c1',
        role: 'couple',
        body: 'ペット同伴は可能ですか？',
        sources: null,
        created_at: '2026-12-18T00:02:00Z',
        handoff: null,
      },
      {
        id: 'm6',
        conversation_id: 'c1',
        role: 'ai',
        body: '担当者に確認します。',
        sources: null,
        created_at: '2026-12-18T00:02:01Z',
        handoff: 'sent',
      },
    ];

    const html = renderToStaticMarkup(
      createElement(AiChat, {
        caseId: 'case-1',
        initialConversationId: 'c1',
        initialMessages: messages,
      }),
    );

    expect(html).toContain('>あなた<');
    expect(html).toContain('>AI<');
    expect(html).toContain('bg-primary');
    expect(html).toContain('text-white');
    expect(html).toContain('bg-surface');
    expect(html).not.toContain('bg-surface-muted');
    expect(html).toContain('根拠: 駐車場のご案内');
    expect(html).toContain('この質問を担当者に送る');
    expect(html).toContain('案件チャットに送りました');
    expect(html).toContain('href="/mypage/chat"');
    expect(html).toContain('案件チャットを開く');
    expect(html).toContain('0 / 500字');
    expect(html).toContain('placeholder=');
  });
});
