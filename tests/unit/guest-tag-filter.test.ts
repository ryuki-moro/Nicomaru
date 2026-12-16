/** ゲストの絞り込みタグは、回答に使われているものだけを並べる。 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { GuestResponseBrowser } from '@/components/guests/GuestResponseBrowser';
import type { GuestResponse } from '@/lib/services/guests';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const response: GuestResponse = {
  id: 'r1',
  attending: true,
  guestSide: 'bride',
  relationship: 'friend',
  respondedAt: '2026-12-01T00:00:00.000Z',
  postalCode: '100-0001',
  address: '東京都千代田区千代田1-1',
  mergedAt: null,
  duplicateOf: null,
  people: [
    {
      id: 'p1',
      fullName: '山田 花子',
      kana: 'やまだ はなこ',
      ageCategory: 'adult',
      gender: 'female',
      allergyNote: '',
      assistanceNeeds: [],
      assistanceNote: '',
      tagIds: [],
      relationship: 'friend',
      answeredRelationship: 'friend',
      checked: false,
      seatRole: null,
      customSeatTitle: null,
      seatTitle: '新婦友人',
      suggestedSeatTitle: '新婦友人',
    },
  ],
};

const render = (responses: GuestResponse[]) =>
  renderToStaticMarkup(
    createElement(GuestResponseBrowser, {
      caseId: 'c1',
      responses,
      merged: [],
      tags: [],
      editable: false,
    }),
  );

describe('絞り込みタグ', () => {
  it('回答に使われているタグだけを並べる', () => {
    const markup = render([response]);
    expect(markup).toContain('新婦側');
    expect(markup).toContain('友人');
    expect(markup).not.toContain('新郎側');
    expect(markup).not.toContain('親族');
  });

  it('回答が無ければ絞り込みの欄ごと出さない', () => {
    expect(render([])).not.toContain('タグで絞り込む');
  });
});

describe('確認待ちの人数', () => {
  it('重なっている古い回答は、人数の集計と同じく数えない（#726）', () => {
    const older: GuestResponse = {
      ...response,
      id: 'r0',
      respondedAt: '2026-11-01T00:00:00.000Z',
      duplicateOf: 'r1',
      people: [{ ...response.people[0], id: 'p0' }],
    };
    expect(render([response, older])).toContain('確認待ちのご出席が1名います');
  });
});
