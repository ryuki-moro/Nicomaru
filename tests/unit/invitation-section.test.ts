import * as React from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: vi.fn(),
}));

import {
  InvitationSection,
  shouldShowChannelSelector,
} from '@/app/(staff)/cases/[caseId]/InvitationSection';

let invitationsOverride: unknown = null;

beforeEach(() => {
  invitationsOverride = null;
  vi.clearAllMocks();
  let index = 0;
  vi.mocked(React.useState).mockImplementation(((initial: unknown) => {
    const i = index++;
    const value =
      i === 0 && invitationsOverride !== null
        ? invitationsOverride
        : typeof initial === 'function'
          ? initial()
          : initial;
    return [value, vi.fn()];
  }) as unknown as typeof React.useState);
});

describe('shouldShowChannelSelector（#563）', () => {
  it('送信可能チャネルが1種類のみ（既定のメールのみ）のときは表示しない', () => {
    expect(shouldShowChannelSelector(false, [{ state: 'unused' }])).toBe(false);
    expect(shouldShowChannelSelector(false, [{ state: 'expired' }], ['email'])).toBe(false);
  });

  it('複数チャネルがあっても全員登録済みの案件では表示しない', () => {
    expect(
      shouldShowChannelSelector(false, [{ state: 'used' }, { state: 'used' }], ['email', 'line']),
    ).toBe(false);
  });

  it('readOnly または招待一覧が空・未取得のときは表示しない', () => {
    expect(shouldShowChannelSelector(true, [{ state: 'unused' }], ['email', 'line'])).toBe(false);
    expect(shouldShowChannelSelector(false, null, ['email', 'line'])).toBe(false);
    expect(shouldShowChannelSelector(false, [], ['email', 'line'])).toBe(false);
  });

  it('複数チャネルがあり未登録の招待が残っているときだけ表示する', () => {
    expect(
      shouldShowChannelSelector(false, [{ state: 'used' }, { state: 'unused' }], ['email', 'line']),
    ).toBe(true);
    expect(shouldShowChannelSelector(false, [{ state: 'expired' }], ['email', 'line'])).toBe(true);
  });
});

describe('InvitationSection の送信方法選択欄（#563）', () => {
  const baseInvitation = {
    id: 'inv-1',
    targetPartnerRole: 'bride' as const,
    channel: 'email' as const,
    createdAt: '2026-12-01T00:00:00Z',
    expiresAt: '2026-12-15T00:00:00Z',
    lastSentAt: null,
    hasEmail: true,
  };

  it('未登録の招待があってもチャネルがメール1種のみのため送信方法の選択欄を出さない', () => {
    invitationsOverride = [{ ...baseInvitation, state: 'unused' }];
    const html = renderToStaticMarkup(
      createElement(InvitationSection, { caseId: 'case-1', readOnly: false }),
    );
    expect(html).toContain('再発行して送信');
    expect(html).not.toContain('id="invitation-channel"');
    expect(html).not.toContain('送信方法');
  });

  it('全員登録済みの案件では再送信ボタンも送信方法の選択欄も出さない', () => {
    invitationsOverride = [
      { ...baseInvitation, id: 'inv-1', targetPartnerRole: 'groom', state: 'used' },
      { ...baseInvitation, id: 'inv-2', targetPartnerRole: 'bride', state: 'used' },
    ];
    const html = renderToStaticMarkup(
      createElement(InvitationSection, { caseId: 'case-1', readOnly: false }),
    );
    expect(html).toContain('登録済み');
    expect(html).not.toContain('再発行して送信');
    expect(html).not.toContain('id="invitation-channel"');
    expect(html).not.toContain('送信方法');
  });
});
