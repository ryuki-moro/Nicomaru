import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { listCases, listMessages } = vi.hoisted(() => ({
  listCases: vi.fn(),
  listMessages: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({
  requirePageUser: async () => ({ id: 'couple-1', role: 'couple', displayName: '山田 太郎' }),
}));
vi.mock('@/lib/d1/runtime', () => ({ localDB: async () => ({}) }));
vi.mock('@/lib/d1/cases', () => ({ listCases }));
vi.mock('@/lib/d1/messages', () => ({ listMessages, MESSAGE_RETRACT_WINDOW_MS: 300_000 }));
vi.mock('@/components/chat/ChatPanel', () => ({
  ChatPanel: ({ caseId }: { caseId: string }) =>
    createElement('div', { 'data-chat-panel': caseId }),
}));
// 案件なしの案内（非同期・#460）の出し分けは sheet-reliability.test.ts で確かめる
vi.mock('@/components/ui/NoCaseNotice', () => ({
  NoCaseNotice: () => createElement('p', { 'data-no-case-notice': '' }),
}));

import CoupleChatPage from '@/app/(couple)/mypage/chat/page';

describe('新郎新婦チャット画面（#450）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('案件があるときは PC 幅で 560px に広げる data-wide-form を付与する', async () => {
    listCases.mockResolvedValue({ items: [{ id: 'case-1' }] });
    listMessages.mockResolvedValue({ items: [], hasMore: false });

    const html = renderToStaticMarkup(await CoupleChatPage());

    expect(html).toContain('data-wide-form');
    expect(html).toContain('data-chat-panel="case-1"');
  });

  it('案件が無いときは案内メッセージだけを表示する', async () => {
    listCases.mockResolvedValue({ items: [] });

    const html = renderToStaticMarkup(await CoupleChatPage());

    expect(html).toContain('data-no-case-notice');
    expect(html).not.toContain('data-chat-panel');
  });
});
