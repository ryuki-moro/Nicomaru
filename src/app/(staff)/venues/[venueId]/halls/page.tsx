/**
 * 式場の会場（ホール）の一覧・登録・変更（#412、構想資料 6.6「会場」タブ）。
 *
 * system_admin は式場詳細から、admin・planner はナビの「会場」から開く。
 * 会場の実寸（幅・奥行き）と高砂の位置は、案件の席次の会場図に使う。
 */
import { Breadcrumbs, homeCrumbFor } from '@/components/layout/Breadcrumbs';
import { requirePageUser } from '@/lib/auth/session';
import type { VenueHall } from '@/lib/d1/halls';
import Link from '@/components/Link';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { HallManager } from './HallManager';
export const dynamic = 'force-dynamic';

export default async function VenueHallsPage({ params }: { params: Promise<{ venueId: string }> }) {
  const user = await requirePageUser('system_admin', 'admin', 'planner');
  const { venueId } = await params;
  if (!z.string().uuid().safeParse(venueId).success) notFound();
  let data: { venue: { id: string; name: string }; halls: VenueHall[] } | null = null;
  let loadFailed = false;
  try {
    const { localDB } = await import('@/lib/d1/runtime');
    const { listVenueHalls } = await import('@/lib/d1/halls');
    data = await listVenueHalls(await localDB(), user, venueId);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === 'NOT_FOUND') notFound();
    if (code === 'FORBIDDEN') redirect('/error?code=403');
    loadFailed = true;
  }
  const systemAdmin = user.role === 'system_admin';
  const venueName = data?.venue.name ?? '式場';

  return (
    <div className="space-y-4">
      <Breadcrumbs
        items={[
          homeCrumbFor(user.role),
          ...(systemAdmin
            ? [
                { label: '式場一覧', href: '/venues' },
                { label: venueName, href: `/venues/${venueId}` },
              ]
            : []),
          { label: '会場' },
        ]}
      />
      <h1 className="page-title">{systemAdmin ? `${venueName}の会場` : '会場'}</h1>

      {loadFailed || !data ? (
        <div className="card space-y-3">
          <p role="alert" className="banner-error">
            会場を読み込めませんでした。時間をおいて開き直してください。
          </p>
          <a href={`/venues/${venueId}/halls`} className="btn-primary w-auto px-5 text-center">
            もう一度読み込む
          </a>
        </div>
      ) : (
        <>
          <p className="text-caption text-text-muted">
            幅と奥行きは、案件の席次で会場図の縦横比になります。案件の会場は案件の「編集」で選びます。
          </p>
          <HallManager venueId={venueId} halls={data.halls} />
          {systemAdmin && (
            <Link href={`/venues/${venueId}`} className="btn-secondary w-auto px-5 text-center">
              式場の詳細へ戻る
            </Link>
          )}
        </>
      )}
    </div>
  );
}
