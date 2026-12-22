import type { listCases } from '@/lib/d1/cases';
/**
 * K01 案件一覧画面（planner／admin）
 *
 * 正本: 基本設計書 Version 1.2 4-3 K01。
 *   - planner は自身の担当のみ、admin は式場内全件（絞り込みは RLS の accessible_case_ids() が担う）
 *   - 表示範囲フィルタ（進行中／アーカイブ済み。アーカイブ済みは admin のみ選択可）
 *   - 並びの既定は挙式日順。リスクが高い順にも切り替えられる（機能6-2、Phase 2）
 *   - 既定50件、同着は id を最終タイブレークに用いる
 *   - アーカイブ済み案件の行には「復元する」（機能2-6、admin のみ）
 *   - 目で探す手がかりのカップル名を先頭に置き、案件番号はその下の補足にする。
 *     状態は既定の「進行中」を省き、それ以外（下書き・完了・アーカイブ済み）だけを出す（#344）
 *
 * Route Handler は経由しない。
 */
import { UnreadBadge } from '@/components/chat/UnreadBadge';
import { Breadcrumbs, DASHBOARD_CRUMB } from '@/components/layout/Breadcrumbs';
import { EmptyState } from '@/components/ui/EmptyState';
import { ReloadButton } from '@/components/ui/ReloadButton';
import { RiskBadge, RiskNotCalculated } from '@/components/ui/RiskBadge';
import { getAppUser, requirePageUser } from '@/lib/auth/session';
import { CASE_STATUS_LABEL, LIST_PAGE_SIZE } from '@/lib/constants';
import { caseProgressLabel, isPostWedding } from '@/lib/case-display';
import { formatDate } from '@/lib/format';
import { resolvePage } from '@/lib/pagination';
import { SEARCH_SCAN_LIMIT, type CaseListItem } from '@/lib/services/cases';
import { revalidatePath } from 'next/cache';
import Link from '@/components/Link';
import { redirect } from 'next/navigation';
import { CaseArchivedNotice } from './CaseArchivedNotice';
import { CaseScopeNotice } from './CaseScopeNotice';
import { caseDetailHref, caseListHref, resolveScope, type CaseListState } from './caseListLinks';
export const metadata = { title: '案件一覧' };
export const dynamic = 'force-dynamic';
/**
 * アーカイブ解除（機能2-6）。
 * PATCH /api/cases/{caseId}（archived:false）と同じ RPC を呼ぶ。
 * ボタン1つのためにクライアントコンポーネントを増やさず、Server Action で完結させる（6-5）。
 * 権限（admin のみ）は apply_case_update() 側でも検証される。
 */
async function restoreCase(formData: FormData) {
  'use server';
  const caseId = String(formData.get('caseId') ?? '');
  if (!caseId) return;
  const actor = await getAppUser();
  // Server Action は layout の判定を通らないため、ここでも admin に限る
  if (!actor || actor.role !== 'admin') redirect('/error?code=403');
  try {
    {
      const { localDB } = await import('@/lib/d1/runtime');
      const { patchCase } = await import('@/lib/d1/cases');
      await patchCase(await localDB(), actor, caseId, { archived: false });
    }
  } catch {
    redirect('/cases?scope=archived&error=restore');
  }
  revalidatePath('/cases');
  redirect('/cases');
}
interface Props {
  searchParams: Promise<{
    q?: string;
    scope?: string;
    page?: string | string[];
    error?: string;
    sort?: string;
  }>;
}
export default async function CaseListPage({ searchParams }: Props) {
  const user = await requirePageUser('planner', 'admin');
  const params = await searchParams;
  const canSeeArchived = user.role === 'admin' || user.role === 'system_admin';
  // 案件登録（K03）は planner／admin のみ。ボタンと空状態の案内をこの判定でそろえる
  const canCreate = user.role === 'planner' || user.role === 'admin';
  const scope = resolveScope(params.scope, canSeeArchived);
  // 4-3 K01: 並び順の既定は挙式日順。リスクスコア順は機能6-2（Phase 2）で追加する。
  const sort = params.sort === 'risk' ? 'risk' : 'wedding_date';
  const keyword = (params.q ?? '').trim();
  const page = resolvePage(params.page);
  const offset = (page - 1) * LIST_PAGE_SIZE;
  // 取得・復号・並べ替え・キーワード絞り込みはサービス層に置く。
  // 画面と GET /api/cases に同じ処理が二重にあり、挙動が食い違っていた（#18）。
  let visible: CaseListItem[] = [];
  let hasNext = false;
  let truncated = false;
  let total: number | null = null;
  let loadError = false;
  let chatUnread: Record<string, number> = {};
  try {
    const load = async (options: Parameters<typeof listCases>[2]) => {
      const { localDB } = await import('@/lib/d1/runtime');
      return (await import('@/lib/d1/cases')).listCases(await localDB(), user, options);
    };
    const result = await load({
      scope,
      sort,
      keyword,
      offset,
      limit: LIST_PAGE_SIZE,
    });
    visible = result.items;
    hasNext = result.hasNext;
    truncated = result.truncated;
    total = result.total;
    // チャットの未読件数。補助表示なので、取れなくても一覧は出す
    try {
      const { localDB } = await import('@/lib/d1/runtime');
      const { unreadCounts } = await import('@/lib/d1/messages');
      chatUnread = await unreadCounts(
        await localDB(),
        user,
        visible.map((row) => row.id),
      );
    } catch {
      chatUnread = {};
    }
  } catch {
    loadError = true;
  }
  // 一覧のいまの表示。ページ送りのリンクと、詳細へ引き継ぐ条件（#394）を同じ形で組み立てる
  const listState: CaseListState = { q: keyword, scope, sort, page };
  const linkTo = (next: { page: number }) => caseListHref({ ...listState, ...next });
  // 全行同じになる状態は出さない。進行中の一覧の「進行中」、アーカイブ済みの一覧の「アーカイブ済み」は省く（#344）
  // 挙式日を過ぎた進行中の案件は「式後」と示す（式後だけの一覧では全行同じなので省く）
  const statusNote = (row: CaseListItem) =>
    [
      row.status === 'active' || (scope === 'archived' && row.status === 'archived')
        ? null
        : CASE_STATUS_LABEL[row.status],
      scope === 'active' && isPostWedding(row.weddingDate) ? '式後' : null,
    ]
      .filter(Boolean)
      .join('・') || null;
  const clearKeywordSearch = new URLSearchParams();
  if (scope !== 'active') clearKeywordSearch.set('scope', scope);
  if (sort === 'risk') clearKeywordSearch.set('sort', sort);
  const clearKeywordQuery = clearKeywordSearch.toString();
  const clearKeywordHref = clearKeywordQuery ? `/cases?${clearKeywordQuery}` : '/cases';
  return (
    <div className="space-y-4">
      <Breadcrumbs items={[DASHBOARD_CRUMB, { label: '案件一覧' }]} />

      <div className="flex items-center justify-between gap-3">
        <h1 className="page-title">案件一覧</h1>
        {canCreate && (
          <Link href="/cases/new" className="btn-primary w-auto whitespace-nowrap px-5 text-center">
            新規案件登録
          </Link>
        )}
      </div>

      <CaseArchivedNotice />

      {params.error === 'restore' && (
        <div role="alert" className="banner-error">
          <span>復元できませんでした。時間をおいてもう一度お試しください。</span>
        </div>
      )}

      <CaseScopeNotice state={listState} count={loadError || truncated ? null : total} />

      {/* 検索・表示範囲フィルタ。GET フォームなので状態はURLに残り、共有・再読込に耐える */}
      <form method="get" action="/cases" className="card flex flex-wrap items-end gap-3">
        <div className="min-w-[200px] flex-1">
          <label htmlFor="q" className="field-label">
            検索キーワード（案件番号・カップル名）
          </label>
          <input
            key={keyword}
            id="q"
            name="q"
            type="search"
            enterKeyHint="search"
            defaultValue={keyword}
            className="field"
            maxLength={100}
          />
        </div>

        {!canSeeArchived && scope === 'delayed' && (
          <input type="hidden" name="scope" value="delayed" />
        )}

        {canSeeArchived && (
          <div className="min-w-[160px]">
            <label htmlFor="scope" className="field-label">
              表示範囲
            </label>
            <select id="scope" name="scope" defaultValue={scope} className="field">
              <option value="active">進行中</option>
              <option value="delayed">遅れそう（挙式前）</option>
              <option value="after">式後（アーカイブ前）</option>
              <option value="orphan">担当者が停止・削除済み</option>
              <option value="archived">アーカイブ済み</option>
            </select>
          </div>
        )}

        <div className="min-w-[160px]">
          <label htmlFor="sort" className="field-label">
            並び順
          </label>
          <select id="sort" name="sort" defaultValue={sort} className="field">
            <option value="wedding_date">挙式日順</option>
            <option value="risk">遅れそうな順</option>
          </select>
        </div>

        <button type="submit" className="btn-secondary w-auto px-6">
          絞り込む
        </button>
        {keyword && (
          <Link href={clearKeywordHref} className="btn-ghost">
            検索を解除
          </Link>
        )}
      </form>

      {loadError && (
        <div role="alert" className="banner-error">
          <span>案件一覧を読み込めませんでした。時間をおいて開き直してください。</span>
          <ReloadButton />
        </div>
      )}

      {!loadError && visible.length === 0 && (
        <div className="space-y-2">
          <EmptyState
            message={
              keyword
                ? '条件に合う案件は見つかりませんでした。キーワードを変えてお試しください。'
                : scope === 'archived'
                  ? 'アーカイブ済みの案件はありません。'
                  : scope === 'after'
                    ? '挙式日を過ぎて、アーカイブしていない案件はありません。'
                    : scope === 'delayed'
                      ? '遅れそうな案件はありません。'
                      : scope === 'orphan'
                        ? '担当者が停止・削除済みの案件はありません。'
                        : canCreate
                          ? 'まだ案件がありません。上の「新規案件登録」から登録できます。'
                          : 'まだ案件がありません。案件は各式場のプランナーまたは式場管理者が登録します。'
            }
          />
          {keyword && (
            <Link href={clearKeywordHref} className="btn-ghost inline-block">
              検索を解除して一覧に戻る
            </Link>
          )}
        </div>
      )}

      {visible.length > 0 && (
        /*
          スマホ（640px未満）では表を横に送らないと進捗と遅れの度合いが見えない（#302）。
          案件ごとのカードにし、カップル名・挙式日・進捗・遅れの度合いを縦に並べる。
          PCは従来どおりの表。両方を描画し、画面幅で片方だけを出す。
        */
        <ul className="space-y-2 sm:hidden" aria-label="案件一覧">
          {visible.map((row) => (
            <li key={row.id} className="card space-y-2">
              <div>
                <Link href={caseDetailHref(row.id, listState)} className="table-link">
                  {row.coupleName || '（氏名未登録）'}
                </Link>
                <UnreadBadge count={chatUnread[row.id] ?? 0} />
                <p className="text-label text-text-muted">
                  <span className="whitespace-nowrap">{row.caseCode}</span>・{row.planTypeName}
                  {scope === 'orphan' && <>・担当：{row.plannerName ?? '未設定'}</>}
                  {statusNote(row) && <>・{statusNote(row)}</>}
                </p>
              </div>
              <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 text-body">
                <dt className="text-caption text-text-muted">挙式日</dt>
                <dd>{formatDate(row.weddingDate)}</dd>
                <dt className="text-caption text-text-muted">やることの進捗</dt>
                <dd>{caseProgressLabel(row.done, row.total)}</dd>
                {scope !== 'archived' && (
                  <>
                    <dt className="text-caption text-text-muted">遅れの度合い</dt>
                    <dd>
                      {/* カードでは「—」だけだと何もないのか読めないため、未算出を文字で出す */}
                      {row.risk ? (
                        <RiskBadge level={row.risk.score_level} reasons={row.risk.reasons ?? []} />
                      ) : (
                        <span className="text-text-muted">
                          {isPostWedding(row.weddingDate) ? '式後' : '未算出'}
                        </span>
                      )}
                    </dd>
                  </>
                )}
              </dl>
              {scope === 'archived' && canSeeArchived && (
                <form action={restoreCase}>
                  <input type="hidden" name="caseId" value={row.id} />
                  <button type="submit" className="btn-ghost">
                    復元する
                  </button>
                </form>
              )}
              {scope === 'after' && (
                <Link href={`/cases/${row.id}/archive`} className="btn-ghost inline-block">
                  アーカイブする
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}

      {visible.length > 0 && (
        <div className="table-wrap hidden sm:block">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">カップル名</th>
                <th scope="col">挙式日</th>
                <th scope="col">プラン</th>
                {scope === 'orphan' && <th scope="col">担当者</th>}
                <th scope="col">やることの進捗</th>
                {scope !== 'archived' && <th scope="col">遅れの度合い</th>}
                {(scope === 'archived' || scope === 'after') && <th scope="col">操作</th>}
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.id}>
                  {/* 案件詳細を開くリンクは行に1つ（カップル名）。案件番号は下に補足として出す */}
                  <td>
                    <Link href={caseDetailHref(row.id, listState)} className="table-link">
                      {row.coupleName || '（氏名未登録）'}
                    </Link>
                    <UnreadBadge count={chatUnread[row.id] ?? 0} />
                    {/* 案件番号は途中で折り返すと読み違えやすいので1行に保つ */}
                    <span className="block whitespace-nowrap text-caption text-text-muted">
                      {row.caseCode}
                      {statusNote(row) && <>・{statusNote(row)}</>}
                    </span>
                  </td>
                  <td>{formatDate(row.weddingDate)}</td>
                  <td>{row.planTypeName}</td>
                  {scope === 'orphan' && <td>{row.plannerName ?? '未設定'}</td>}
                  <td>{caseProgressLabel(row.done, row.total)}</td>
                  {scope !== 'archived' && (
                    <td>
                      {/* 6-8: 現在値を読むだけ。ここでは再計算しない。
                    未算出を空欄にすると「リスクが低い」と読まれるため明示する */}
                      {row.risk ? (
                        <RiskBadge level={row.risk.score_level} reasons={row.risk.reasons ?? []} />
                      ) : isPostWedding(row.weddingDate) ? (
                        <span className="badge-neutral">式後</span>
                      ) : (
                        <RiskNotCalculated />
                      )}
                    </td>
                  )}
                  {scope === 'archived' && canSeeArchived && (
                    <td>
                      <form action={restoreCase}>
                        <input type="hidden" name="caseId" value={row.id} />
                        <button type="submit" className="btn-ghost">
                          復元する
                        </button>
                      </form>
                    </td>
                  )}
                  {scope === 'after' && (
                    <td>
                      <Link href={`/cases/${row.id}/archive`} className="btn-ghost">
                        アーカイブする
                      </Link>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(page > 1 || hasNext) && (
        <nav aria-label="ページ送り" className="flex items-center justify-between text-body">
          {page > 1 ? (
            <Link href={linkTo({ page: page - 1 })} className="btn-ghost">
              前の{LIST_PAGE_SIZE}件
            </Link>
          ) : (
            <span />
          )}
          <span className="text-caption text-text-muted">{page} ページ目</span>
          {hasNext ? (
            <Link href={linkTo({ page: page + 1 })} className="btn-ghost">
              次の{LIST_PAGE_SIZE}件
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}

      {keyword && truncated && (
        <p className="text-label text-text-muted">
          該当が多いため先頭{SEARCH_SCAN_LIMIT}件までを対象に検索しています。
          キーワードを追加すると絞り込めます。
        </p>
      )}
    </div>
  );
}
