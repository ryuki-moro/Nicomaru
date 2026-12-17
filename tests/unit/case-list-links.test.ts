import { describe, expect, it } from 'vitest';

import {
  caseDetailHref,
  caseEditHref,
  caseListHref,
  resolveCaseListState,
  type CaseListState,
} from '@/app/(staff)/cases/caseListLinks';

const CASE_ID = '00000000-0000-4000-8000-000000000001';
const planner = { canSeeArchived: false };
const admin = { canSeeArchived: true };

describe('案件一覧 ⇄ 案件詳細・案件変更の検索条件の引き継ぎ（#394）', () => {
  it('既定の条件（進行中・挙式日順・1ページ目・検索語なし）はクエリを付けない', () => {
    expect(caseListHref()).toBe('/cases');
    expect(caseDetailHref(CASE_ID)).toBe(`/cases/${CASE_ID}`);
    expect(caseEditHref(CASE_ID)).toBe(`/cases/${CASE_ID}/edit`);
    expect(caseDetailHref(CASE_ID, resolveCaseListState({}, planner))).toBe(`/cases/${CASE_ID}`);
  });

  it('検索語・表示範囲・並び順・ページを詳細と変更画面の URL に載せる', () => {
    const state: CaseListState = { q: '架空 花子', scope: 'archived', sort: 'risk', page: 2 };
    const search = 'q=%E6%9E%B6%E7%A9%BA+%E8%8A%B1%E5%AD%90&scope=archived&sort=risk&page=2';
    expect(caseListHref(state)).toBe(`/cases?${search}`);
    expect(caseDetailHref(CASE_ID, state)).toBe(`/cases/${CASE_ID}?${search}`);
    expect(caseEditHref(CASE_ID, state)).toBe(`/cases/${CASE_ID}/edit?${search}`);
  });

  it('一覧 → 詳細 → 編集 → 詳細 → 一覧と渡しても、開く前と同じ一覧に戻る', () => {
    const state: CaseListState = { q: 'C-0001', scope: 'active', sort: 'risk', page: 3 };
    const detail = new URL(caseDetailHref(CASE_ID, state), 'https://app.example.test');
    const onDetail = resolveCaseListState(Object.fromEntries(detail.searchParams), planner);
    const edit = new URL(caseEditHref(CASE_ID, onDetail), 'https://app.example.test');
    const onEdit = resolveCaseListState(Object.fromEntries(edit.searchParams), planner);
    const back = new URL(caseDetailHref(CASE_ID, onEdit), 'https://app.example.test');
    const onBack = resolveCaseListState(Object.fromEntries(back.searchParams), planner);
    expect(caseListHref(onBack)).toBe('/cases?q=C-0001&sort=risk&page=3');
  });

  it('検索語は前後の空白を除いて引き継ぐ', () => {
    expect(resolveCaseListState({ q: '  架空  ' }, planner).q).toBe('架空');
  });

  it('アーカイブ済みの表示範囲は admin 系だけに引き継ぐ', () => {
    expect(resolveCaseListState({ scope: 'archived' }, admin).scope).toBe('archived');
    expect(resolveCaseListState({ scope: 'archived' }, planner).scope).toBe('active');
    expect(resolveCaseListState({ scope: 'after' }, admin).scope).toBe('after');
    expect(resolveCaseListState({ scope: 'after' }, planner).scope).toBe('active');
    expect(resolveCaseListState({ scope: 'orphan' }, admin).scope).toBe('orphan');
    expect(resolveCaseListState({ scope: 'orphan' }, planner).scope).toBe('active');
    expect(resolveCaseListState({ scope: 'delayed' }, planner).scope).toBe('delayed');
  });

  it.each([
    ['長すぎる検索語', { q: 'あ'.repeat(101) }],
    ['検索語が複数', { q: ['架空', '試験'] }],
    ['知らない並び順', { sort: 'created_at' }],
    ['並び順が複数', { sort: ['risk', 'risk'] }],
    ['知らない表示範囲', { scope: 'deleted' }],
    ['外のURL', { scope: 'https://evil.example.test', sort: '//evil.example.test' }],
    ['ページが0', { page: '0' }],
    ['ページが数字でない', { page: '2abc' }],
    ['ページが負', { page: '-1' }],
    ['ページが大きすぎる', { page: '99999999999' }],
  ])('無効な値（%s）は通常の一覧へ寄せる', (_label, query) => {
    expect(caseListHref(resolveCaseListState(query, admin))).toBe('/cases');
  });

  it('100文字ちょうどの検索語は引き継ぐ', () => {
    expect(resolveCaseListState({ q: 'あ'.repeat(100) }, planner).q).toHaveLength(100);
  });
});
