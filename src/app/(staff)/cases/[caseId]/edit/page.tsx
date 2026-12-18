/**
 * K04 案件変更画面（planner／admin）
 *
 * 正本: 基本設計書 Version 1.2 4-3 K04。
 *   - K03 と同一項目（登録済み値を初期表示。案件番号は変更不可）
 *   - 「担当プランナー」を追加し、自式場の planner から選択する（変更は admin のみ）
 *   - 挙式日・プラン種別の変更時は確定前に差分確認ダイアログ（実装は CaseEditForm）
 *   - 会場（#412）は自式場の利用中の会場から選ぶ。席次の会場図が実寸の縦横比になる
 */
import { Breadcrumbs, DASHBOARD_CRUMB } from '@/components/layout/Breadcrumbs';
import { requirePageUser } from '@/lib/auth/session';
import { type PartnerRole } from '@/lib/constants';
import { readPii } from '@/lib/crypto';
import { formatCoupleNames, formatDate } from '@/lib/format';
import { redirect } from 'next/navigation';
import {
  caseDetailHref,
  caseListHref,
  resolveCaseListState,
  type CaseListQuery,
} from '../../caseListLinks';
import { HandoverPanel } from '../HandoverPanel';
import { CaseEditForm, type CaseEditInitial } from './CaseEditForm';
export const dynamic = 'force-dynamic';
interface CaseRow {
  id: string;
  case_code: string;
  wedding_date: string;
  wedding_time: string | null;
  guest_count: number | null;
  plan_type_id: string | null;
  primary_planner_id: string;
  hall_id: string | null;
  archived_at: string | null;
  couple_profiles: {
    partner_role: PartnerRole;
    full_name: string;
    email: string | null;
    is_primary_contact: boolean;
  }[];
}
export default async function CaseEditPage({
  params,
  searchParams,
}: {
  params: Promise<{
    caseId: string;
  }>;
  searchParams?: Promise<CaseListQuery>;
}) {
  const user = await requirePageUser('planner', 'admin');
  const { caseId } = await params;
  // 詳細から引き継いだ一覧の検索条件（#394）。保存・キャンセルで戻る詳細にそのまま載せる
  const listState = resolveCaseListState((await searchParams) ?? {}, {
    canSeeArchived: user.role === 'admin' || user.role === 'system_admin',
  });
  const detailHref = caseDetailHref(caseId, listState);
  let row: CaseRow;
  let plans: {
    id: string;
    name: string;
  }[];
  let halls: {
    id: string;
    name: string;
  }[];
  let planners:
    | {
        id: string;
        displayName: string;
      }[]
    | null = null;
  let handover: Awaited<ReturnType<typeof import('@/lib/d1/ai-ext').handoverPanelData>> | null =
    null;
  {
    const { localDB } = await import('@/lib/d1/runtime');
    const { caseRow, plannerChoices } = await import('@/lib/d1/cases');
    const db = await localDB();
    let venueId: string;
    try {
      const found = await caseRow(db, user, caseId);
      row = found;
      venueId = found.venue_id;
    } catch (error) {
      if (
        (
          error as {
            code?: string;
          }
        ).code === 'NOT_FOUND'
      )
        redirect('/error');
      throw error;
    }
    if (row.archived_at) redirect(`/cases/${caseId}`);
    plans = (
      await db
        .prepare('SELECT id,name FROM plan_types WHERE venue_id=? AND active=1 ORDER BY name')
        .bind(venueId)
        .all<{
          id: string;
          name: string;
        }>()
    ).results;
    // 停止中の会場は選べないが、今の案件に設定済みならそのまま出す
    halls = (
      await db
        .prepare(
          'SELECT id,name FROM venue_halls WHERE venue_id=? AND (active=1 OR id=?) ORDER BY name,id',
        )
        .bind(venueId, row.hall_id)
        .all<{
          id: string;
          name: string;
        }>()
    ).results;
    if (user.role === 'admin' || user.role === 'system_admin')
      planners = await plannerChoices(db, venueId, row.primary_planner_id);
    // 担当を変えるのは admin だけ。引継ぎサマリーの下書きもここから依頼する（9-9）。
    if (planners) {
      const { handoverPanelData } = await import('@/lib/d1/ai-ext');
      handover = await handoverPanelData(db, user, caseId);
    }
  }
  const coupleName = formatCoupleNames(
    row.couple_profiles.map((profile) => ({
      partnerRole: profile.partner_role,
      fullName: readPii(profile.full_name),
    })),
  );
  const groom = row.couple_profiles.find((p) => p.partner_role === 'groom');
  const bride = row.couple_profiles.find((p) => p.partner_role === 'bride');
  const primary = row.couple_profiles.find((p) => p.is_primary_contact);
  const initial: CaseEditInitial = {
    weddingDate: row.wedding_date,
    weddingTime: row.wedding_time ? row.wedding_time.slice(0, 5) : '',
    // 氏名・メールは暗号化列。初期表示のために復号する（13-1）。
    // 読めない値はそのまま表示する（readPii）。未変更の項目は PATCH の対象外なので、
    // プランナーが触らない限り暗号文が再送信されることはない。
    groomName: readPii(groom?.full_name),
    brideName: readPii(bride?.full_name),
    contactEmail: readPii(primary?.email),
    primaryContact: primary?.partner_role ?? 'bride',
    guestCount: row.guest_count === null ? '' : String(row.guest_count),
    planTypeId: row.plan_type_id ?? '',
    hallId: row.hall_id ?? '',
    primaryPlannerId: row.primary_planner_id,
  };
  return (
    <div className="space-y-4">
      <Breadcrumbs
        items={[
          DASHBOARD_CRUMB,
          { label: '案件一覧', href: caseListHref(listState) },
          { label: row.case_code, href: detailHref },
          { label: '案件変更' },
        ]}
      />

      <h1 className="page-title">案件変更</h1>
      <p className="mt-1 text-label text-text-muted">
        {row.case_code}
        {coupleName && ` / ${coupleName} さま`} ・ 挙式日 {formatDate(row.wedding_date)}
      </p>

      <CaseEditForm
        caseId={row.id}
        caseCode={row.case_code}
        detailHref={detailHref}
        initial={initial}
        plans={plans}
        halls={halls}
        planners={planners}
      />

      {handover && (
        <section className="card" aria-labelledby="handover-heading">
          <h2 id="handover-heading" className="section-head">
            担当の引継ぎ
          </h2>
          <HandoverPanel
            caseId={row.id}
            aiAvailable={handover.aiAvailable}
            fallback={handover.fallback}
            job={handover.job}
          />
        </section>
      )}
    </div>
  );
}
