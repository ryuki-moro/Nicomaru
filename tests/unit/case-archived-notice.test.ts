import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  usePathname: () => '/cases',
  useSearchParams: () => new URLSearchParams('archived=1'),
}));

import { CaseArchivedNotice } from '@/app/(staff)/cases/CaseArchivedNotice';
import {
  CASE_ARCHIVED_PARAM,
  caseListHref,
  resolveCaseListState,
} from '@/app/(staff)/cases/caseListLinks';

describe('アーカイブ完了の知らせ', () => {
  it('知らせの枠（role="status"）を先に空で描き、文言は表示後に入れる', () => {
    expect(renderToStaticMarkup(createElement(CaseArchivedNotice))).toBe(
      '<div role="status"></div>',
    );
  });

  it('印は一覧の条件やリンクに引き継がない', () => {
    const state = resolveCaseListState(
      { sort: 'risk', [CASE_ARCHIVED_PARAM]: '1' },
      { canSeeArchived: true },
    );
    expect(caseListHref(state)).toBe('/cases?sort=risk');
  });
});
