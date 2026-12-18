/**
 * 演出（couple 向け、#417）。会場図と360度写真の上に演出ピンを置いて提出する。
 * 案件に会場が無ければ、使えない理由を出す。
 */
import { StagePlanEditor } from '@/components/stage/StagePlanEditor';
import { EmptyState } from '@/components/ui/EmptyState';
import { requirePageUser } from '@/lib/auth/session';
import Link from '@/components/Link';
export const metadata = { title: '演出' };
export const dynamic = 'force-dynamic';

export default async function CoupleStagePage({
  searchParams,
}: {
  searchParams?: Promise<{ pin?: string | string[] }>;
}) {
  const user = await requirePageUser('couple');
  let data: {
    caseId: string;
    hallSize: NonNullable<
      Awaited<ReturnType<(typeof import('@/lib/d1/halls'))['loadCaseHallSize']>>
    >;
    plan: Awaited<ReturnType<(typeof import('@/lib/d1/stage'))['loadStagePlan']>>;
    tour: Awaited<ReturnType<(typeof import('@/lib/d1/panoramas'))['loadCaseTour']>>;
  } | null = null;
  try {
    const { localDB } = await import('@/lib/d1/runtime');
    const { listCases } = await import('@/lib/d1/cases');
    const { loadCaseHallSize } = await import('@/lib/d1/halls');
    const { loadCaseTour } = await import('@/lib/d1/panoramas');
    const { loadStagePlan } = await import('@/lib/d1/stage');
    const db = await localDB();
    const caseId = (await listCases(db, user)).items[0]?.id;
    if (caseId) {
      const [hallSize, plan, tour] = await Promise.all([
        loadCaseHallSize(db, user, caseId),
        loadStagePlan(db, user, caseId),
        loadCaseTour(db, user, caseId),
      ]);
      if (hallSize) data = { caseId, hallSize, plan, tour };
    }
  } catch (error) {
    console.error('[mypage/stage] 演出を読み込めませんでした', error);
    return (
      <div role="alert" className="banner-error">
        <span>情報を読み込めませんでした。時間をおいて開き直してください。</span>
      </div>
    );
  }
  if (!data)
    return (
      <div className="flex flex-col gap-[14px]">
        <h1 className="page-title">演出</h1>
        <EmptyState message="会場がまだ決まっていないため、演出は使えません。プランナーが会場を設定すると使えるようになります。" />
        <Link href="/mypage" className="btn-secondary block text-center">
          マイページへ戻る
        </Link>
      </div>
    );
  // チャットの参照から開いたときのピン（?pin=）。この案件に無い id は無視する
  const pin = (await searchParams)?.pin;
  return (
    // PC幅では席次と同じく広げる（layout.tsx の data-wide-seating）
    <div className="flex flex-col gap-[14px]" data-wide-seating>
      <h1 className="page-title">演出</h1>
      <StagePlanEditor
        caseId={data.caseId}
        plan={data.plan}
        hallSize={data.hallSize}
        tour={data.tour}
        initialPinId={typeof pin === 'string' ? pin : null}
      />
      <Link href="/mypage" className="btn-secondary block text-center">
        マイページへ戻る
      </Link>
    </div>
  );
}
