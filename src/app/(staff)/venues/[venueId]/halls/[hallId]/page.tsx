/**
 * 会場の360度写真（#414、構想資料 6.6「会場」タブ）。写真の登録、会場図上の地点の配置、
 * 地点間のつながりと、会場の3D（#964）を設定する。新郎新婦は案件の会場がこの会場のとき、マイページの「会場を見る」で見る。
 */
import { Breadcrumbs, DASHBOARD_CRUMB } from '@/components/layout/Breadcrumbs';
import { requirePageUser } from '@/lib/auth/session';
import Link from '@/components/Link';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { PanoramaManager } from './PanoramaManager';
import { SplatManager } from './SplatManager';
export const dynamic = 'force-dynamic';

export default async function HallPanoramasPage({
  params,
}: {
  params: Promise<{ venueId: string; hallId: string }>;
}) {
  const user = await requirePageUser('system_admin', 'admin', 'planner');
  const { venueId, hallId } = await params;
  const id = z.string().uuid();
  if (!id.safeParse(venueId).success || !id.safeParse(hallId).success) notFound();
  let data: Awaited<ReturnType<(typeof import('@/lib/d1/panoramas'))['listHallPanoramas']>> | null =
    null;
  try {
    const { localDB } = await import('@/lib/d1/runtime');
    const { listHallPanoramas } = await import('@/lib/d1/panoramas');
    data = await listHallPanoramas(await localDB(), user, venueId, hallId);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === 'NOT_FOUND') notFound();
    if (code === 'FORBIDDEN') redirect('/error?code=403');
  }
  const systemAdmin = user.role === 'system_admin';
  const hallsHref = `/venues/${venueId}/halls`;

  return (
    <div className="space-y-4">
      <Breadcrumbs
        items={[
          DASHBOARD_CRUMB,
          ...(systemAdmin
            ? [
                { label: '式場一覧', href: '/venues' },
                { label: '式場', href: `/venues/${venueId}` },
              ]
            : []),
          { label: '会場', href: hallsHref },
          { label: data?.hall.name ?? '360度写真' },
        ]}
      />
      <h1 className="page-title">{data ? `${data.hall.name}の360度写真` : '360度写真'}</h1>
      {data ? (
        <>
          <PanoramaManager venueId={venueId} {...data} />
          <SplatManager venueId={venueId} hall={data.hall} />
        </>
      ) : (
        <div className="card space-y-3">
          <p role="alert" className="banner-error">
            写真を読み込めませんでした。時間をおいて開き直してください。
          </p>
          <a href={`${hallsHref}/${hallId}`} className="btn-primary w-auto px-5 text-center">
            もう一度読み込む
          </a>
        </div>
      )}
      <Link href={hallsHref} className="btn-secondary w-auto px-5 text-center">
        会場の一覧へ戻る
      </Link>
    </div>
  );
}
