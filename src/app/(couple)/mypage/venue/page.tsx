/**
 * 会場を見る（couple 向け、#414）。案件の会場の360度写真を、地点を移りながら見る。
 * 会場が未設定か、見られる写真が無ければマイページへ戻す（マイページにも入口を出さない）。
 */
import { PanoramaTour } from '@/components/venue/PanoramaTour';
import { requirePageUser } from '@/lib/auth/session';
import Link from 'next/link';
import { redirect } from 'next/navigation';
export const metadata = { title: '会場を見る' };
export const dynamic = 'force-dynamic';

export default async function CoupleVenuePage() {
  const user = await requirePageUser('couple');
  let tour: Awaited<ReturnType<(typeof import('@/lib/d1/panoramas'))['loadCaseTour']>> = null;
  try {
    const { localDB } = await import('@/lib/d1/runtime');
    const { listCases } = await import('@/lib/d1/cases');
    const { loadCaseTour } = await import('@/lib/d1/panoramas');
    const db = await localDB();
    const caseId = (await listCases(db, user)).items[0]?.id;
    if (caseId) tour = await loadCaseTour(db, user, caseId);
  } catch (error) {
    console.error('[mypage/venue] 会場の写真を読み込めませんでした', error);
    return (
      <div role="alert" className="banner-error">
        <span>情報を読み込めませんでした。時間をおいて開き直してください。</span>
      </div>
    );
  }
  if (!tour) redirect('/mypage');
  return (
    // PC幅では席次と同じく広げる（layout.tsx の data-wide-seating）
    <div className="flex flex-col gap-[14px]" data-wide-seating>
      <h1 className="page-title">{tour.hall.name}</h1>
      <PanoramaTour tour={tour} />
      <Link href="/mypage" className="btn-secondary block text-center">
        マイページへ戻る
      </Link>
    </div>
  );
}
