/**
 * U01 利用者一覧画面（admin／system_admin）。
 *
 * 正本: 基本設計書 Version 1.2 4-3「U01：検索キーワード。一覧（氏名・メール・種別・状態）。
 * admin は式場内、system_admin は全体」。
 *
 * 範囲（式場内／全体）は user_profiles_select が決めるので、ここでは条件を書かない。
 * 検索フォームは GET で自分自身に戻す素の form にし、クライアント JS を増やさない。
 *
 * 4-3 一覧画面共通：既定の表示件数は50件、以降はページング。
 * 打ち切るだけでは51件目以降の利用者を編集・停止できなくなるため、
 * K01／M02 と同じく1件多く取って前後リンクを出す（?page=）。
 */
import { Breadcrumbs, homeCrumbFor } from '@/components/layout/Breadcrumbs';
import { createdRoleLabelFor, usersLabelFor } from '@/components/layout/staffNavItems';
import { requirePageUser } from '@/lib/auth/session';
import { LIST_PAGE_SIZE } from '@/lib/constants';
import { resolvePage } from '@/lib/pagination';
import { sanitizeKeyword, type UserProfileRow } from '@/lib/services/users';
import Link from '@/components/Link';
import { ReloadButton } from '@/components/ui/ReloadButton';
import { UserDeletedNotice } from './UserDeletedNotice';
import { UserTable, type UserListRow } from './UserTable';
/** 検索条件を保ったままページを送る。q は利用者が入力した文字列をそのまま持ち回す。 */
function pageHref(q: string | undefined, page: number): string {
  const query = new URLSearchParams();
  if (q) query.set('q', q);
  if (page > 1) query.set('page', String(page));
  const search = query.toString();
  return search ? `/users?${search}` : '/users';
}
export default async function UserListPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    page?: string | string[];
  }>;
}) {
  const { q, page: pageParam } = await searchParams;
  const page = resolvePage(pageParam);
  const user = await requirePageUser('admin', 'system_admin');
  const keyword = sanitizeKeyword(q);
  const d1 = true;
  // 取得・検索語のエスケープ・次ページ判定はサービス層に置く。
  // 同じ処理が GET /api/admin/users にもあり、片方だけ直す事故が起こりうる形だった（#18）。
  let profiles: (UserProfileRow & {
    venue_name?: string | null;
    manageable: boolean;
  })[] = [];
  let hasNext = false;
  let loadError = false;
  try {
    const result = await (
      await import('@/lib/d1/staff')
    ).listStaff(await (await import('@/lib/d1/runtime')).localDB(), user, { keyword: q, page });
    profiles = result.rows;
    hasNext = result.hasNext;
  } catch {
    loadError = true;
  }
  // 所属式場名は system_admin のときだけ必要。admin は自式場しか見えないため列を出さない
  const showVenue = user.role === 'system_admin';
  const venueNames = new Map<string, string>();
  for (const p of profiles)
    if (p.venue_id && p.venue_name) venueNames.set(p.venue_id, p.venue_name);
  const rows: UserListRow[] = profiles.map((profile) => ({
    id: profile.id,
    displayName: profile.display_name,
    email: profile.email,
    role: profile.role,
    status: profile.status,
    venueName: profile.venue_id ? (venueNames.get(profile.venue_id) ?? null) : null,
    manageable: profile.manageable,
  }));
  return (
    <div className="space-y-4">
      <Breadcrumbs items={[homeCrumbFor(user.role), { label: usersLabelFor(user.role) }]} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-title">{usersLabelFor(user.role)}</h1>
        <Link href="/users/new" className="btn-primary w-auto">
          {createdRoleLabelFor(user.role)}を登録
        </Link>
      </div>

      <UserDeletedNotice />

      <form method="get" className="card flex flex-wrap items-end gap-3">
        <div className="min-w-[14rem] flex-1">
          <label className="field-label" htmlFor="user-search">
            検索キーワード（氏名・メールアドレス）
          </label>
          <input
            id="user-search"
            name="q"
            type="search"
            enterKeyHint="search"
            className="field"
            defaultValue={q ?? ''}
            placeholder="例）山田"
          />
        </div>
        <button type="submit" className="btn-secondary w-auto">
          検索
        </button>
        {keyword && (
          <Link href="/users" className="btn-ghost">
            条件をクリア
          </Link>
        )}
      </form>

      {loadError ? (
        <div role="alert" className="banner-error">
          <span>利用者を読み込めませんでした。時間をおいて開き直してください。</span>
          <ReloadButton />
        </div>
      ) : (
        <UserTable rows={rows} showVenue={showVenue} currentUserId={user.id} />
      )}

      {!loadError && (page > 1 || hasNext) && (
        <nav aria-label="ページ送り" className="flex items-center justify-between">
          {page > 1 ? (
            <Link href={pageHref(q, page - 1)} className="btn-ghost">
              前の{LIST_PAGE_SIZE}件
            </Link>
          ) : (
            <span />
          )}
          <span className="text-caption text-text-muted">{page} ページ目</span>
          {hasNext && (
            <Link href={pageHref(q, page + 1)} className="btn-ghost">
              次の{LIST_PAGE_SIZE}件
            </Link>
          )}
        </nav>
      )}

      <p className="text-label text-text-muted">
        新郎新婦のアカウントは案件の招待URLから作成されるため、この画面には表示されません。
        1ページの表示は{LIST_PAGE_SIZE}件です。続きは「次の{LIST_PAGE_SIZE}件」から、
        目的の利用者が決まっているときは検索キーワードで絞り込んでください。
      </p>
    </div>
  );
}
