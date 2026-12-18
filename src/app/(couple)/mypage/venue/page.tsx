/**
 * 会場を見る（couple 向け、#414）。案件の会場の360度写真を、地点を移りながら見る。
 * 送られた配置パターンの卓名と、席次のゲスト名も重ねる（#415。?layout= で初めに出すものを指定）。
 * ?table= があれば、その卓に近い地点から高砂を向いて開く（#416「この席からの眺め」）。
 * 会場が未設定か、見られる写真が無ければ、見られない理由を出す。
 */
import { SeatingTour } from '@/components/venue/SeatingTour';
import { EmptyState } from '@/components/ui/EmptyState';
import { requirePageUser } from '@/lib/auth/session';
import Link from '@/components/Link';
export const metadata = { title: '会場を見る' };
export const dynamic = 'force-dynamic';

export default async function CoupleVenuePage({
  searchParams,
}: {
  searchParams: Promise<{ layout?: string | string[]; table?: string | string[] }>;
}) {
  const user = await requirePageUser('couple');
  const { layout, table } = await searchParams;
  type Panoramas = typeof import('@/lib/d1/panoramas');
  let tour: Awaited<ReturnType<Panoramas['loadCaseTour']>> = null;
  let seating: Awaited<ReturnType<Panoramas['loadSeatingOverlays']>> = {
    overlays: [],
    chartLayoutId: null,
  };
  try {
    const { localDB } = await import('@/lib/d1/runtime');
    const { listCases } = await import('@/lib/d1/cases');
    const { loadCaseTour, loadSeatingOverlays } = await import('@/lib/d1/panoramas');
    const db = await localDB();
    const caseId = (await listCases(db, user)).items[0]?.id;
    if (caseId) tour = await loadCaseTour(db, user, caseId);
    if (caseId && tour) seating = await loadSeatingOverlays(db, user, caseId);
  } catch (error) {
    console.error('[mypage/venue] 会場の写真を読み込めませんでした', error);
    return (
      <div role="alert" className="banner-error">
        <span>情報を読み込めませんでした。時間をおいて開き直してください。</span>
      </div>
    );
  }
  if (!tour)
    return (
      <div className="flex flex-col gap-[14px]">
        <h1 className="page-title">会場を見る</h1>
        <EmptyState message="会場の写真がまだ届いていません。プランナーが会場を設定すると見られるようになります。" />
        <Link href="/mypage" className="btn-secondary block text-center">
          マイページへ戻る
        </Link>
      </div>
    );
  return (
    // PC幅では席次と同じく広げる（layout.tsx の data-wide-seating）
    <div className="flex flex-col gap-[14px]" data-wide-seating>
      <div>
        <h1 className="page-title">会場を見る</h1>
        <p className="mt-1 text-label text-text-muted">{tour.hall.name}</p>
      </div>
      <SeatingTour
        tour={tour}
        overlays={seating.overlays}
        chartLayoutId={seating.chartLayoutId}
        initialLayoutId={typeof layout === 'string' ? layout : seating.chartLayoutId}
        initialTableId={typeof table === 'string' ? table : null}
      />
      <Link href="/mypage" className="btn-secondary block text-center">
        マイページへ戻る
      </Link>
    </div>
  );
}
