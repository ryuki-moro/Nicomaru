/**
 * K01 案件一覧 ⇄ K02 案件詳細 ⇄ K04 案件変更の行き来（#394）。
 *
 * 一覧で絞り込んだ条件（検索語・並び順・ページ・表示範囲）を詳細・変更画面の URL に載せ、
 * 画面内の「案件一覧」で同じ条件の一覧へ戻す。同じ条件で案件を順に編集するときに、
 * 1件ごとに絞り込みと並べ替えをやり直さなくて済むようにする。
 * やること一覧（taskLinks.ts、#301）と同じく、URL をそのまま戻り先に使わず、
 * 決まった形の値だけを受け付けて一覧の URL を組み立て直す（外のサイトへ誘導させない）。
 * 詳細を直接開いたときや値が不正なときは、既定の一覧（進行中・挙式日順・1ページ目）へ寄せる。
 */
import { resolvePage } from '@/lib/pagination';

/** 一覧の検索欄の maxLength と合わせる。これより長い値は手で作られた URL とみなして捨てる。 */
export const CASE_KEYWORD_MAX = 100;

/**
 * after: 挙式日を過ぎて、まだアーカイブしていない案件（式後）
 * orphan: 担当のプランナーが停止・削除済みの進行中の案件
 * delayed: 挙式前で、遅れそうな度合いが「注意」以上の案件（ダッシュボードの「遅れそうな案件」と同じ数え方）
 */
export type CaseListScope = 'active' | 'archived' | 'after' | 'orphan' | 'delayed';
export type CaseListSort = 'wedding_date' | 'risk';

/** 案件一覧のいまの表示。 */
export interface CaseListState {
  q: string;
  scope: CaseListScope;
  sort: CaseListSort;
  page: number;
}

/** 詳細・変更画面が受け取るクエリ（Next.js の searchParams の形）。 */
export type CaseListQuery = Record<string, string | string[] | undefined>;

const CASE_LIST = '/cases';

export const DEFAULT_CASE_LIST_STATE: CaseListState = {
  q: '',
  scope: 'active',
  sort: 'wedding_date',
  page: 1,
};

export function resolveScope(raw: string | undefined, canSeeArchived: boolean): CaseListScope {
  if (raw === 'delayed') return raw;
  return canSeeArchived && (raw === 'archived' || raw === 'after' || raw === 'orphan')
    ? raw
    : 'active';
}

function single(raw: string | string[] | undefined): string | undefined {
  return typeof raw === 'string' ? raw : undefined;
}

/**
 * クエリから一覧の表示を決める。アーカイブ済みは見られるロール（admin 系）だけに通し、
 * 知らない値・重複した値は既定へ寄せる。
 */
export function resolveCaseListState(
  query: CaseListQuery = {},
  options: { canSeeArchived: boolean },
): CaseListState {
  const rawKeyword = (single(query.q) ?? '').trim();
  return {
    q: rawKeyword.length <= CASE_KEYWORD_MAX ? rawKeyword : '',
    scope: resolveScope(single(query.scope), options.canSeeArchived),
    sort: single(query.sort) === 'risk' ? 'risk' : 'wedding_date',
    page: resolvePage(query.page),
  };
}

/** 既定値は付けず、URL を短く保つ。一覧のページ送りと同じ並び（q・scope・sort・page）にする。 */
export function caseListQuery(state: CaseListState = DEFAULT_CASE_LIST_STATE): string {
  const search = new URLSearchParams();
  if (state.q) search.set('q', state.q);
  if (state.scope !== 'active') search.set('scope', state.scope);
  if (state.sort === 'risk') search.set('sort', 'risk');
  if (state.page > 1) search.set('page', String(state.page));
  return search.toString();
}

function withQuery(path: string, state?: CaseListState): string {
  const search = caseListQuery(state);
  return search ? `${path}?${search}` : path;
}

/** 案件一覧の URL。 */
export function caseListHref(state?: CaseListState): string {
  return withQuery(CASE_LIST, state);
}

/** 案件詳細（K02）の URL。一覧の表示を載せる。 */
export function caseDetailHref(caseId: string, state?: CaseListState): string {
  return withQuery(`${CASE_LIST}/${caseId}`, state);
}

/** アーカイブ後に一覧へ付ける印。一覧の CaseArchivedNotice が一度だけ「アーカイブしました」を出す。 */
export const CASE_ARCHIVED_PARAM = 'archived';

/** 保存後に詳細へ付ける印。詳細の CaseUpdatedNotice が一度だけ「更新しました」を出す（#395）。 */
export const CASE_UPDATED_PARAM = 'updated';

/** 案件変更の保存後に戻る詳細の URL。一覧の条件（#394）はそのまま残し、知らせの印だけを足す。 */
export function caseUpdatedHref(detailHref: string): string {
  return `${detailHref}${detailHref.includes('?') ? '&' : '?'}${CASE_UPDATED_PARAM}=1`;
}

/** 案件変更（K04）の URL。保存・キャンセル後に戻る詳細へ一覧の表示を引き継ぐ。 */
export function caseEditHref(caseId: string, state?: CaseListState): string {
  return withQuery(`${CASE_LIST}/${caseId}/edit`, state);
}
