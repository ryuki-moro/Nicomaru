import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';

import { CaseScopeNotice } from '@/app/(staff)/cases/CaseScopeNotice';
import type { CaseListState } from '@/app/(staff)/cases/caseListLinks';

const base: CaseListState = { q: '', scope: 'active', sort: 'wedding_date', page: 1 };
const render = (state: CaseListState, count: number | null) =>
  renderToStaticMarkup(createElement(CaseScopeNotice, { state, count }));

describe('案件一覧の絞り込み表示', () => {
  it('進行中（既定）では何も出さない', () => {
    expect(render(base, 3)).toBe('');
  });

  it('遅れそうな案件の絞り込み中は件数と解除リンクを出す', () => {
    const html = render({ ...base, scope: 'delayed', sort: 'risk' }, 4);
    expect(html).toContain('遅れそうな案件だけを表示中（4件）');
    expect(html).toContain('href="/cases?sort=risk"');
    expect(html).toContain('すべての案件を表示');
  });

  it('解除リンクは scope とページだけを外し、検索語と並び順は残す', () => {
    const html = render({ q: '田中', scope: 'archived', sort: 'risk', page: 2 }, 1);
    expect(html).toContain('アーカイブ済みの案件だけを表示中（1件）');
    expect(html).toContain(`href="/cases?q=${encodeURIComponent('田中')}&amp;sort=risk"`);
  });

  it('件数が分からないときは件数を出さない', () => {
    expect(render({ ...base, scope: 'orphan' }, null)).toContain(
      '担当者が停止・削除済みの案件だけを表示中</span>',
    );
  });
});
