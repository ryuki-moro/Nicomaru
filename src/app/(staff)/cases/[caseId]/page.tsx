/**
 * K02 案件詳細画面（planner／admin）
 *
 * 正本: 基本設計書 Version 1.2 4-3 K02。
 *   - 基本情報（案件番号・挙式日・新郎新婦氏名・人数・プラン種別）、宿題進捗
 *   - 招待状況セクション（planner／admin のみ）
 *   - 宿題一覧セクション（planner／admin のみ、機能5-5）
 *   - ボタン：編集（K04、planner／admin）、アーカイブ（K05、admin のみ）
 *
 * リスクスコアは Phase 2 のため表示しない。
 * couple 向けの K02 は (couple) 側の画面として別に用意する（本画面は (staff) レイアウト配下）。
 */
import Link from '@/components/Link';
import { CaseAiPanels } from './CaseAiPanels';
import { GuestCheckPanel } from './GuestCheckPanel';
import { checkGuestResponses } from '@/lib/ai/guestCheck';
import { GuestResponseList } from '@/components/guests/GuestResponseList';
import { Breadcrumbs, DASHBOARD_CRUMB } from '@/components/layout/Breadcrumbs';
import { SeatingChartReview } from '@/components/seating/SeatingChartReview';
import { StagePlanReview } from '@/components/stage/StagePlanReview';
import { SeatingLayoutEditor } from '@/components/seating/SeatingLayoutEditor';
import type { RiskReasonView } from '@/components/ui/RiskBadge';
import { requirePageUser } from '@/lib/auth/session';
import {
  CASE_STATUS_LABEL,
  COUPLE_PROFILE_COLUMNS,
  INCOMPLETE_TASK_STATUSES,
  PARTNER_ROLE_LABEL,
  type CaseStatus,
  type Importance,
  type PartnerRole,
  type RiskLevel,
  type SubmissionFormat,
  type TaskStatus,
} from '@/lib/constants';
import { isPostWedding } from '@/lib/case-display';
import { readPii } from '@/lib/crypto';
import { demoLogin } from '@/lib/d1/mode';
import { formatCoupleNames, formatDate, sortPartnersByRole, todayInJst } from '@/lib/format';
import { AUTO_GUEST_TAGS, customTagKey } from '@/lib/guest-tags';
import { compareGuestCount } from '@/lib/guest-count';
import { summarizeGuestResponses } from '@/lib/services/guests';
import { seatGuestsFromBook } from '@/lib/seating/guests';
import { countedResponses } from '@/lib/services/guests';
import { needsFrom } from '@/lib/seating/layout';
import { redirect } from 'next/navigation';
import {
  caseEditHref,
  caseListHref,
  resolveCaseListState,
  type CaseListQuery,
} from '../caseListLinks';
import { CaseActions, CaseBasicInfo } from './CaseOverview';
import { CaseUpdatedNotice } from './CaseUpdatedNotice';
import { InvitationSection } from './InvitationSection';
import { RiskSection, type CaseRisk } from './RiskSection';
import { TaskSection, type CaseTaskRow } from './TaskSection';
export const dynamic = 'force-dynamic';
/** ページ内の目次。id は下の各セクションに付けたものと対応させる。 */
const SECTION_LINKS = [
  { id: 'basic', label: '基本情報' },
  { id: 'risk', label: '遅れの度合い' },
  { id: 'tasks', label: 'やること' },
  { id: 'invitation', label: '招待状況' },
  { id: 'guests', label: 'ゲストの出欠' },
  { id: 'seating', label: '席次' },
  // 案件に会場があるときだけ出す（下の filter）
  { id: 'stage', label: '演出' },
  { id: 'ai', label: 'AIの補助' },
] as const;
interface CaseRow {
  id: string;
  case_code: string;
  wedding_date: string;
  wedding_time: string | null;
  status: CaseStatus;
  guest_count: number | null;
  hall_name: string | null;
  plan_type_id: string | null;
  archived_at: string | null;
  plan_types: {
    name: string;
  } | null;
  user_profiles: {
    display_name: string;
  } | null;
  couple_profiles: {
    partner_role: PartnerRole;
    full_name: string;
    email: string | null;
    is_primary_contact: boolean;
  }[];
  case_tasks: {
    id: string;
    title: string;
    due_date: string;
    status: TaskStatus;
    importance: Importance;
    display_order: number;
    submission_format: SubmissionFormat;
    submission_id: string | null;
    attachment_file_id: string | null;
    attachment_name: string | null;
  }[];
  /** 現在値は case_id ごと1件だが、埋め込みは配列で返るので is_current で絞る（6-8） */
  risk_score_snapshots: {
    score_value: number;
    score_level: RiskLevel;
    reasons: RiskReasonView[] | null;
    calculated_at: string;
    is_current: boolean;
  }[];
}
/** 席次（#180〜#182、D1版）。補助表示なので、読めなくても案件詳細は出す（null はエラー表示）。 */
async function loadD1Seating(
  user: {
    id: string;
  },
  caseId: string,
) {
  try {
    const { localDB } = await import('@/lib/d1/runtime');
    const { loadSeatingChart, loadSeatingLayouts } = await import('@/lib/d1/seating');
    const { loadCaseHallSize } = await import('@/lib/d1/halls');
    const { loadCaseTour } = await import('@/lib/d1/panoramas');
    const db = await localDB();
    const [layouts, chart, hallSize, tour] = await Promise.all([
      loadSeatingLayouts(db, user, caseId),
      loadSeatingChart(db, user, caseId),
      loadCaseHallSize(db, user, caseId),
      loadCaseTour(db, user, caseId),
    ]);
    return { layouts, chart, hallSize, hasTour: tour !== null };
  } catch (error) {
    console.error('[case] D1の席次を読み込めませんでした', error);
    return null;
  }
}
/**
 * 演出ピン（#417）。案件に会場が無ければ undefined（セクションを出さない）。
 * 補助表示なので、読めなくても案件詳細は出す（null はエラー表示）。
 */
async function loadD1Stage(user: { id: string }, caseId: string) {
  try {
    const { localDB } = await import('@/lib/d1/runtime');
    const { loadCaseHallSize } = await import('@/lib/d1/halls');
    const { loadCaseTour } = await import('@/lib/d1/panoramas');
    const { loadStagePlan } = await import('@/lib/d1/stage');
    const db = await localDB();
    const hallSize = await loadCaseHallSize(db, user, caseId);
    if (!hallSize) return undefined;
    const [plan, tour] = await Promise.all([
      loadStagePlan(db, user, caseId),
      loadCaseTour(db, user, caseId),
    ]);
    return { hallSize, plan, tour };
  } catch (error) {
    console.error('[case] 演出を読み込めませんでした', error);
    return null;
  }
}
/** 補助表示なので、読めなくても案件詳細は出す（null はエラー表示）。 */
async function loadD1GuestBook(
  user: {
    id: string;
  },
  caseId: string,
) {
  try {
    const { localDB } = await import('@/lib/d1/runtime');
    const { loadGuestBook: load } = await import('@/lib/d1/guests');
    return await load(await localDB(), user, caseId);
  } catch (error) {
    console.error('[case] D1のゲスト回答を読み込めませんでした', error);
    return null;
  }
}
export default async function CaseDetailPage({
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
  // 一覧から開いたときの検索語・並び順・ページ・表示範囲（#394）。
  // 「案件一覧」と「編集」へ引き継ぎ、同じ条件の一覧へ戻れるようにする
  const query = (await searchParams) ?? {};
  // チャットの演出ピンの参照から開いたときのピン（?pin=）。この案件に無い id は無視する
  const linkedPinId = typeof query.pin === 'string' ? query.pin : null;
  const listState = resolveCaseListState(query, {
    canSeeArchived: user.role === 'admin' || user.role === 'system_admin',
  });
  const d1 = true;
  let row: CaseRow;
  {
    const { localDB } = await import('@/lib/d1/runtime');
    const { caseRow } = await import('@/lib/d1/cases');
    try {
      row = await caseRow(await localDB(), user, caseId);
    } catch (error) {
      if (
        (
          error as {
            code?: string;
          }
        ).code === 'NOT_FOUND'
      )
        redirect('/error?code=404');
      throw error;
    }
  }
  // チャットの未読件数。補助表示なので、取れなくても案件詳細は出す
  let chatUnread = 0;
  if (!row.archived_at) {
    try {
      const { localDB } = await import('@/lib/d1/runtime');
      const { unreadCounts } = await import('@/lib/d1/messages');
      chatUnread = (await unreadCounts(await localDB(), user, [row.id]))[row.id] ?? 0;
    } catch {
      chatUnread = 0;
    }
  }
  // 6-8: 現在値を読むだけ。表示のたびに再計算はしない。
  const snapshot = row.risk_score_snapshots?.find((r) => r.is_current) ?? null;
  const currentRisk: CaseRisk | null = snapshot
    ? {
        scoreValue: snapshot.score_value,
        scoreLevel: snapshot.score_level,
        reasons: snapshot.reasons ?? [],
        calculatedAt: snapshot.calculated_at,
      }
    : null;
  const partners = sortPartnersByRole(
    row.couple_profiles.map((profile) => ({
      partnerRole: profile.partner_role,
      // 氏名・メールは暗号化列。表示時に復号する（13-1）。
      // 復号できない値で画面ごと 500 にしないよう readPii を使う（読めない値はそのまま出す）
      fullName: readPii(profile.full_name),
      email: readPii(profile.email),
      isPrimaryContact: profile.is_primary_contact,
    })),
  );
  // 9-1 の分類（7-2「画面: D02, K02」）。
  // 一覧の補助表示なので、取得に失敗しても案件詳細は出す。
  const classifications = new Map<string, string[]>();
  const tasks: CaseTaskRow[] = [...row.case_tasks]
    // 一覧の既定並び順は ORDER BY due_date, display_order, id（4-3）
    .sort(
      (a, b) =>
        a.due_date.localeCompare(b.due_date) ||
        a.display_order - b.display_order ||
        a.id.localeCompare(b.id),
    )
    .map((task) => ({
      id: task.id,
      title: task.title,
      dueDate: task.due_date,
      status: task.status,
      importance: task.importance,
      submissionFormat: task.submission_format,
      submissionId: task.submission_id,
      // 期限日の当日はまだ期限内。翌日から期限切れ（提出物確認と同じ）
      overdue: INCOMPLETE_TASK_STATUSES.includes(task.status) && task.due_date < todayInJst(),
      aiLabels: classifications.get(task.id) ?? [],
      attachment: task.attachment_file_id
        ? { id: task.attachment_file_id, name: task.attachment_name ?? 'PDF' }
        : null,
    }));

  // AI拡張（Issue #118、9-8〜9-10）: サーバー側でルール結果を先に作り、最新ジョブがあれば併せて渡す。
  // 集約は ai-ext ヘルパー（D1）で行い、純関数でフォールバックも作る（投入は画面のボタンから汎用APIへ）。
  let aiExt: {
    aiAvailable: boolean;
    handoverFallback: import('@/lib/ai/handover').HandoverSummaryOutput;
    handoverJob: import('@/components/ai/useAiJob').AiJobView | null;
    rescheduleFallback: import('@/lib/ai/reschedule').ReschedulePlanOutput;
    rescheduleShifts: import('@/lib/ai/reschedule').RescheduleShift[];
    rescheduleBounds: { min: string; max: string };
    rescheduleJob: import('@/components/ai/useAiJob').AiJobView | null;
    templateFallback: import('@/lib/ai/template-draft').TemplateDraftOutput;
    templateJob: import('@/components/ai/useAiJob').AiJobView | null;
  } | null = null;
  if (!row.archived_at) {
    try {
      const today = todayInJst();
      const { aggregateHandover, buildHandoverFallback } = await import('@/lib/ai/handover');
      const { buildReschedulePlan } = await import('@/lib/ai/reschedule');
      const { buildTemplateDraft } = await import('@/lib/ai/template-draft');
      const extTasks = row.case_tasks as unknown as {
        id: string;
        title: string;
        status: string;
        due_date: string;
        due_offset_days: number | null;
      }[];
      const aggregate = aggregateHandover(extTasks, today);
      const reschedule = buildReschedulePlan({
        weddingDate: row.wedding_date,
        today,
        tasks: extTasks,
      });
      const templateFallback = buildTemplateDraft({
        existing: extTasks.map((t) => ({
          name: t.title,
          due_offset_days: t.due_offset_days ?? 0,
        })),
        planName: row.plan_types?.name ?? null,
      });
      let aiAvailable = false;
      let handoverJob: import('@/components/ai/useAiJob').AiJobView | null = null;
      let rescheduleJob: import('@/components/ai/useAiJob').AiJobView | null = null;
      let templateJob: import('@/components/ai/useAiJob').AiJobView | null = null;
      if (d1) {
        const { localDB } = await import('@/lib/d1/runtime');
        const db = await localDB();
        const { aiAssistStatus } = await import('@/lib/d1/ai');
        const { latestExtJob } = await import('@/lib/d1/ai-ext');
        const status = await aiAssistStatus(db).catch(() => ({ available: false }));
        aiAvailable = status.available;
        const toView = (
          j: Awaited<ReturnType<typeof latestExtJob>>,
        ): import('@/components/ai/useAiJob').AiJobView | null =>
          j
            ? {
                id: j.id,
                status: j.status,
                output: j.output,
                reviewed_output: j.reviewed_output,
                error_message: j.error_message,
              }
            : null;
        [handoverJob, rescheduleJob, templateJob] = await Promise.all([
          latestExtJob(db, user, row.id, 'handover_summary')
            .then(toView)
            .catch(() => null),
          latestExtJob(db, user, row.id, 'reschedule_plan')
            .then(toView)
            .catch(() => null),
          latestExtJob(db, user, row.id, 'template_draft')
            .then(toView)
            .catch(() => null),
        ]);
      }
      aiExt = {
        aiAvailable,
        handoverFallback: buildHandoverFallback({
          caseCode: row.case_code,
          weddingDate: row.wedding_date,
          today,
          aggregate,
        }),
        handoverJob,
        rescheduleFallback: reschedule.output,
        rescheduleShifts: reschedule.shifts,
        rescheduleBounds: {
          min: today,
          max: new Date(Date.parse(row.wedding_date) - 86400000).toISOString().slice(0, 10),
        },
        rescheduleJob,
        templateFallback,
        templateJob,
      };
    } catch (error) {
      console.warn('[case] AI拡張パネルの準備に失敗しました', error);
      aiExt = null;
    }
  }

  const incomplete = tasks.filter((task) => INCOMPLETE_TASK_STATUSES.includes(task.status)).length;
  const done = tasks.length - incomplete;
  const archived = row.archived_at !== null;
  const isAdmin = user.role === 'admin' || user.role === 'system_admin';
  // ゲストの出欠回答とタグ。回答の追加は新郎新婦が配るURLから行い、タグは新郎新婦が付けたものを確認・修正できる。
  const guestBook = await loadD1GuestBook(user, row.id);
  // 回答の一次チェック（①ルールは毎回かけ直す）と、AIの最新ジョブ・ワーカーの死活。
  // 取れなければ AI 部分を出さないだけで、ルールの指摘は出す。
  const guestCheck = guestBook
    ? await (async () => {
        const result = checkGuestResponses(guestBook.responses);
        const { localDB } = await import('@/lib/d1/runtime');
        const { aiAssistStatus, latestJobForCase } = await import('@/lib/d1/ai');
        const db = await localDB();
        const [status, job] = await Promise.all([
          aiAssistStatus(db).catch(() => ({ available: false })),
          latestJobForCase(db, user, row.id, 'defect_check').catch(() => null),
        ]);
        return {
          ...result,
          aiAvailable: status.available,
          job: job
            ? {
                id: job.id,
                status: job.status,
                output: job.output,
                reviewed_output: job.reviewed_output,
                error_message: job.error_message,
              }
            : null,
        };
      })()
    : null;
  // 席次（#180 配置パターン / #182 承認・差し戻し）。D1版でのみ提供する。
  // 席次のルールに渡す出席人数と「座れる人」の候補は、読み込んだ回答から数える
  const seating = await loadD1Seating(user, row.id);
  const stage = await loadD1Stage(user, row.id);
  const seatingNeeds = needsFrom(
    countedResponses(guestBook?.responses ?? []).map((r) => ({
      attending: r.attending,
      guestSide: r.guestSide,
      relationship: r.relationship,
      people: r.people.length,
    })),
  );
  const attendingPeople = countedResponses(guestBook?.responses ?? [])
    .filter((r) => r.attending)
    .reduce((sum, r) => sum + r.people.length, 0);
  const guestCountCompare = guestBook
    ? compareGuestCount(row.guest_count, summarizeGuestResponses(guestBook.responses))
    : null;
  const seatingTagOptions = [
    ...AUTO_GUEST_TAGS.filter(
      (tag) => tag.key.startsWith('side:') || tag.key.startsWith('relationship:'),
    ).map(({ key, label }) => ({ key, label })),
    ...(guestBook?.tags ?? []).map((tag) => ({ key: customTagKey(tag.id), label: tag.name })),
  ];
  const seatingInfo = guestBook ? seatGuestsFromBook(guestBook).info : {};
  const seatingLayout = seating?.chart.layoutId
    ? (seating.layouts.find((l) => l.id === seating.chart.layoutId) ?? null)
    : null;
  return (
    <div className="space-y-5">
      <Breadcrumbs
        items={[
          DASHBOARD_CRUMB,
          { label: '案件一覧', href: caseListHref(listState) },
          { label: row.case_code },
        ]}
      />

      <div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="page-title">{formatCoupleNames(partners) || '案件詳細'}</h1>
          {!archived && isPostWedding(row.wedding_date) && (
            <span className="badge-neutral">式後</span>
          )}
        </div>
        {/* 案件変更で保存して戻った直後だけ、見出しの下に「案件情報を更新しました」を出す（#395）。
            知らせの枠は空でも置くので、見出しと同じ囲みに入れて余白を増やさない。
            案件ごとに作り直し、前の案件の知らせを持ち越さない */}
        <CaseUpdatedNotice key={row.id} />
      </div>

      {/*
        この案件で行う操作。打ち合わせの前後にいちばん使う準備シートを主操作として大きく出し、
        そのほかは控えめな枠付きボタンにする（スマホでは「その他の操作」に畳む。CaseOverview）。
        アーカイブは取り消しに管理者の操作が要るので、admin 系にだけ、いちばん端に離して置く（4-3 K02／K05）。
        アーカイブ済みの案件はどの画面も開けない（D1 側が archived_at IS NULL で絞る）ので、導線ごと出さない。
      */}
      {!archived && (
        <CaseActions
          caseId={row.id}
          editHref={caseEditHref(row.id, listState)}
          isAdmin={isAdmin}
          chatUnread={chatUnread}
          demoMemo={demoLogin()}
        />
      )}

      {archived && (
        <div className="banner-info">
          <span>
            この案件はアーカイブ済みです。内容の変更はできません。
            {user.role === 'admin' && (
              <>
                元に戻すときは、
                <Link href="/cases?scope=archived" className="underline">
                  アーカイブ済みの案件一覧
                </Link>
                で「復元する」を押してください。
              </>
            )}
          </span>
        </div>
      )}

      {!archived && isAdmin && isPostWedding(row.wedding_date) && (
        <div className="banner-info">
          <span>
            挙式日を過ぎました。やり取りが済んだら
            <Link href={`/cases/${row.id}/archive`} className="underline">
              アーカイブ
            </Link>
            してください。
          </span>
        </div>
      )}

      {/*
        単カラムで長い画面なので、目的の情報へ飛べるページ内の目次を置く。
        スクロールしても上に残し、いまどの案件のどこを見ているかを見失わないようにする。
        押しやすいよう各項目の高さは44pxを確保し、狭い幅では横に流す（折り返して画面を埋めない）。
      */}
      <nav
        aria-label="このページの目次"
        className="no-print sticky top-0 z-10 -mx-4 border-b border-border-light bg-bg px-4"
      >
        <ul className="flex gap-1 overflow-x-auto">
          {SECTION_LINKS.filter(
            (link) =>
              (link.id !== 'stage' || stage !== undefined) && (link.id !== 'risk' || !archived),
          ).map((link) => (
            <li key={link.id} className="shrink-0">
              <a
                href={`#${link.id}`}
                className="flex min-h-[44px] items-center px-3 text-body text-text-secondary underline-offset-4 hover:text-text-primary hover:underline"
              >
                {link.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      {/* 基本情報を先に、リスクはその横（PC）／直後（スマートフォン）に置く。
          「誰のどの案件か」を確かめてからリスクと宿題を読む順にする */}
      <div className="grid gap-5 lg:grid-cols-3">
        <section id="basic" className="card scroll-mt-14 space-y-2 lg:col-span-2">
          <h2 className="section-head">基本情報</h2>
          <CaseBasicInfo
            items={[
              { label: '案件番号', value: row.case_code },
              { label: '状態', value: CASE_STATUS_LABEL[row.status] },
              {
                label: '挙式日',
                value: `${formatDate(row.wedding_date)}${row.wedding_time ? ` ${row.wedding_time.slice(0, 5)}` : ''}`,
                essential: true,
              },
              { label: 'プラン', value: row.plan_types?.name ?? '未設定', essential: true },
              ...partners.map((partner) => ({
                label: `${PARTNER_ROLE_LABEL[partner.partnerRole]}${partner.isPrimaryContact ? '（主連絡先）' : ''}`,
                value: partner.fullName || '（未登録）',
                note: partner.email || undefined,
              })),
              { label: '会場', value: row.hall_name ?? '未設定' },
              {
                label: '人数',
                value: row.guest_count == null ? '未設定' : `${row.guest_count}名`,
                note: guestCountCompare?.attending,
                warn: guestCountCompare?.mismatch ?? undefined,
                essential: true,
              },
              { label: '担当プランナー', value: row.user_profiles?.display_name ?? '未設定' },
              {
                label: 'やることの進捗',
                value:
                  tasks.length === 0
                    ? '未割当'
                    : `${done} / ${tasks.length} 件（${Math.round((done / tasks.length) * 100)}%）`,
                essential: true,
              },
            ]}
          />
        </section>

        {/* 4-3 K02: リスクは planner／admin のみ。couple 向けの案件詳細では表示しない（6-3） */}
        {/* アーカイブ済みは算出の対象外（再計算も拒否される）なので出さない */}
        {!archived && (
          <div id="risk" className="scroll-mt-14">
            <RiskSection
              caseId={row.id}
              risk={currentRisk}
              postWedding={isPostWedding(row.wedding_date)}
            />
          </div>
        )}
      </div>

      {/* 宿題は毎日見るので、招待状況より先に置く */}
      <div id="tasks" className="scroll-mt-14">
        <TaskSection
          caseId={row.id}
          tasks={tasks}
          hasPlanType={row.plan_type_id !== null}
          readOnly={archived}
        />
      </div>

      <div id="invitation" className="scroll-mt-14">
        <InvitationSection caseId={row.id} readOnly={archived} />
      </div>

      {guestBook !== undefined && (
        <section id="guests" className="scroll-mt-14 space-y-3">
          <h2 className="section-head">ゲストの出欠</h2>
          {guestBook === null ? (
            <div role="alert" className="banner-error">
              <span>ゲストの回答を読み込めませんでした。</span>
            </div>
          ) : (
            <>
              <GuestResponseList caseId={row.id} book={guestBook} editable={!archived} />
              {guestCheck && guestCheck.rows.length > 0 && (
                <GuestCheckPanel
                  caseId={row.id}
                  rows={guestCheck.rows}
                  ruleFindings={guestCheck.findings}
                  initialJob={guestCheck.job}
                  aiAvailable={guestCheck.aiAvailable}
                  readOnly={archived}
                />
              )}
            </>
          )}
        </section>
      )}

      {seating !== undefined && (
        <section id="seating" className="scroll-mt-14 space-y-3">
          <h2 className="section-head">卓の配置パターン</h2>
          {seating === null ? (
            <div role="alert" className="banner-error">
              <span>卓の配置パターンを読み込めませんでした。</span>
            </div>
          ) : (
            <SeatingLayoutEditor
              caseId={row.id}
              layouts={seating.layouts}
              needs={seatingNeeds}
              attendingPeople={attendingPeople}
              tagOptions={seatingTagOptions}
              editable={!archived}
              hallSize={seating.hallSize}
            />
          )}
        </section>
      )}

      {seating && (
        <section className="space-y-3">
          <h2 className="section-head">席次の確認</h2>
          <SeatingChartReview
            caseId={row.id}
            chart={seating.chart}
            layout={seatingLayout}
            info={seatingInfo}
            editable={!archived}
            hallSize={seating.hallSize}
            venueHref={seating.hasTour ? `/cases/${row.id}/venue` : null}
          />
        </section>
      )}

      {stage !== undefined && (
        <section id="stage" className="scroll-mt-14 space-y-3">
          <h2 className="section-head">演出</h2>
          {stage === null ? (
            <div role="alert" className="banner-error">
              <span>演出を読み込めませんでした。</span>
            </div>
          ) : (
            <StagePlanReview
              caseId={row.id}
              plan={stage.plan}
              hallSize={stage.hallSize}
              tour={stage.tour}
              editable={!archived}
              initialPinId={linkedPinId}
            />
          )}
        </section>
      )}

      {/* AIの補助は毎回見るものではないので、閉じた状態でページの最後に置く（info-load 高-3） */}
      {aiExt && (
        <CaseAiPanels
          caseId={row.id}
          aiAvailable={aiExt.aiAvailable}
          handoverFallback={aiExt.handoverFallback}
          handoverJob={aiExt.handoverJob}
          rescheduleFallback={aiExt.rescheduleFallback}
          rescheduleShifts={aiExt.rescheduleShifts}
          rescheduleBounds={aiExt.rescheduleBounds}
          rescheduleJob={aiExt.rescheduleJob}
          templateFallback={aiExt.templateFallback}
          templateJob={aiExt.templateJob}
          canRegisterTemplate={user.role === 'admin'}
        />
      )}
    </div>
  );
}
