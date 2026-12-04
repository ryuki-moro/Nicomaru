import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  usePathname: () => '/cases/case-a',
  useSearchParams: () => new URLSearchParams('updated=1'),
}));

import { CaseUpdatedNotice } from '@/app/(staff)/cases/[caseId]/CaseUpdatedNotice';
import {
  caseDetailHref,
  caseListHref,
  caseUpdatedHref,
  resolveCaseListState,
} from '@/app/(staff)/cases/caseListLinks';

const CASE_ID = '00000000-0000-4000-8000-000000000001';

describe('案件情報の更新完了の知らせ（#395）', () => {
  it('保存後に戻る詳細の URL に印を足す。一覧の条件（#394）は残す', () => {
    expect(caseUpdatedHref(caseDetailHref(CASE_ID))).toBe(`/cases/${CASE_ID}?updated=1`);
    expect(
      caseUpdatedHref(caseDetailHref(CASE_ID, { q: '', scope: 'active', sort: 'risk', page: 2 })),
    ).toBe(`/cases/${CASE_ID}?sort=risk&page=2&updated=1`);
  });

  it('印は一覧やほかの画面へのリンクに引き継がない', () => {
    const state = resolveCaseListState({ sort: 'risk', updated: '1' }, { canSeeArchived: false });
    expect(caseListHref(state)).toBe('/cases?sort=risk');
    expect(caseDetailHref('other-case', state)).toBe('/cases/other-case?sort=risk');
  });

  it('知らせの枠（role="status"）を先に空で描き、文言は表示後に入れる', () => {
    const html = renderToStaticMarkup(createElement(CaseUpdatedNotice));
    expect(html).toBe('<div role="status"></div>');
  });
});
