/**
 * スタッフのお知らせ（#870）。本人宛ての通知（席次・演出の提出など）を新しい順に並べる。
 * 式場の送信履歴は /notifications（通知履歴）のまま。
 *
 * 一覧を開いただけでは既読にしない。押した1件を Server Action で既読にして該当画面へ送る
 * （プランナーは何件もたまるので、見に行ったものだけを消したい）。
 */
import Link from '@/components/Link';

import { Breadcrumbs, DASHBOARD_CRUMB } from '@/components/layout/Breadcrumbs';
import { EmptyState } from '@/components/ui/EmptyState';
import { requirePageUser } from '@/lib/auth/session';
import { CASE_WORK_ROLES, LIST_PAGE_SIZE } from '@/lib/constants';
import { listOwnNotifications } from '@/lib/d1/notifications';
import { localDB } from '@/lib/d1/runtime';
import { formatDateTime } from '@/lib/format';
import { resolvePage } from '@/lib/pagination';

import { openNotificationAction } from './actions';

export const metadata = { title: 'お知らせ' };
export const dynamic = 'force-dynamic';

interface Props {
  searchParams: Promise<{ page?: string | string[] }>;
}

export default async function InboxPage({ searchParams }: Props) {
  const user = await requirePageUser(...CASE_WORK_ROLES);
  const page = resolvePage((await searchParams).page);
  const rows = await listOwnNotifications(await localDB(), user, (page - 1) * LIST_PAGE_SIZE);
  const hasNext = rows.length > LIST_PAGE_SIZE;
  const visible = rows.slice(0, LIST_PAGE_SIZE);
  const linkTo = (next: number) => (next > 1 ? `/inbox?page=${next}` : '/inbox');

  return (
    <div className="space-y-4">
      <Breadcrumbs items={[DASHBOARD_CRUMB, { label: 'お知らせ' }]} />
      <h1 className="page-title">お知らせ</h1>

      {visible.length === 0 && <EmptyState message="いまお知らせはありません。" />}

      <ul className="space-y-2">
        {visible.map((item) => (
          <li key={item.id}>
            <form action={openNotificationAction}>
              <input type="hidden" name="id" value={item.id} />
              <button type="submit" className="card block w-full text-left hover:border-border-mid">
                <span className="flex items-start justify-between gap-2">
                  <span
                    className={`text-body text-text-primary ${item.read_at === null ? 'font-bold' : ''}`}
                  >
                    {item.title}
                  </span>
                  {item.read_at === null && (
                    <span
                      className="mt-1.5 inline-block size-2 shrink-0 rounded-full bg-primary"
                      aria-label="未読"
                    />
                  )}
                </span>
                <span className="mt-1 block text-body text-text-secondary">{item.body}</span>
                <span className="mt-2 block text-caption text-text-muted">
                  {formatDateTime(item.created_at)}
                </span>
              </button>
            </form>
          </li>
        ))}
      </ul>

      {(page > 1 || hasNext) && (
        <nav aria-label="ページ送り" className="flex items-center justify-between">
          {page > 1 ? (
            <Link href={linkTo(page - 1)} className="btn-ghost">
              前の{LIST_PAGE_SIZE}件
            </Link>
          ) : (
            <span />
          )}
          <span className="text-caption text-text-muted">{page} ページ目</span>
          {hasNext && (
            <Link href={linkTo(page + 1)} className="btn-ghost">
              次の{LIST_PAGE_SIZE}件
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}
