/**
 * 会場を360度で見る（スタッフ、#415）。案件の会場の360度写真に、配置パターンの卓名と
 * 席次のゲスト名を重ねる。配置パターンは選び直せる（?layout= で初めに出すものを指定）。
 * 席次の確認（SeatingChartReview）の「360度で見る」から開く。?table= があれば、その卓に近い地点から
 * 高砂を向いて開く（#416「この席からの眺め」）。
 */
import Link from '@/components/Link';

import { Breadcrumbs, DASHBOARD_CRUMB } from '@/components/layout/Breadcrumbs';
import { EmptyState } from '@/components/ui/EmptyState';
import { SeatingTour } from '@/components/venue/SeatingTour';
import { requirePageUser } from '@/lib/auth/session';
import { STAFF_ROLES } from '@/lib/constants';
import { caseRow } from '@/lib/d1/cases';
import { loadCaseTour, loadSeatingOverlays } from '@/lib/d1/panoramas';
import { localDB } from '@/lib/d1/runtime';
import { formatCoupleNames, formatDate } from '@/lib/format';
export const metadata = { title: '会場を360度で見る' };
export const dynamic = 'force-dynamic';

export default async function CaseVenuePage({
  params,
  searchParams,
}: {
  params: Promise<{ caseId: string }>;
  searchParams: Promise<{ layout?: string | string[]; table?: string | string[] }>;
}) {
  const { caseId } = await params;
  const { layout, table } = await searchParams;
  const user = await requirePageUser(...STAFF_ROLES);
  const db = await localDB();
  const weddingCase = await caseRow(db, user, caseId);
  const [tour, seating] = await Promise.all([
    loadCaseTour(db, user, caseId),
    loadSeatingOverlays(db, user, caseId),
  ]);
  const caseHref = `/cases/${caseId}`;
  const coupleName = formatCoupleNames(
    weddingCase.couple_profiles.map((p) => ({
      partnerRole: p.partner_role,
      fullName: p.full_name,
    })),
  );

  return (
    <div className="flex flex-col gap-[14px]">
      <Breadcrumbs
        items={[
          DASHBOARD_CRUMB,
          { label: '案件一覧', href: '/cases' },
          { label: weddingCase.case_code, href: caseHref },
          { label: '会場を360度で見る' },
        ]}
      />
      <div>
        <h1 className="page-title">{tour ? tour.hall.name : '会場を360度で見る'}</h1>
        <p className="mt-1 text-label text-text-muted">
          {weddingCase.case_code}
          {coupleName && ` / ${coupleName} さま`} ・ 挙式日 {formatDate(weddingCase.wedding_date)}
        </p>
      </div>
      {tour ? (
        <SeatingTour
          tour={tour}
          overlays={seating.overlays}
          chartLayoutId={seating.chartLayoutId}
          initialLayoutId={typeof layout === 'string' ? layout : seating.chartLayoutId}
          initialTableId={typeof table === 'string' ? table : null}
        />
      ) : (
        <EmptyState message="この案件の会場には、見られる360度写真がまだありません。" />
      )}
      <Link href={`${caseHref}#seating`} className="btn-secondary w-auto px-5 text-center">
        案件の席次へ戻る
      </Link>
    </div>
  );
}
