/**
 * M01 マイページダッシュボード（couple）。
 *
 * 正本: 基本設計書 Version 1.2 4-3「M01 マイページダッシュボード」。
 *   表示項目は「挙式日までの残日数」「次にやること（最大3件）」「未提出宿題件数」の3つに限る。
 *   リスクスコアなど『責められている』と感じさせる表現は使用しない（4-3 M01）ため、
 *   risk_score_snapshots は参照せず、遅延・超過を強調する配色も使わない。
 *
 * どの案件が見えるかは付録A の accessible_case_ids() が決めるため、
 * 本画面では case_id の絞り込みを自前で書かず RLS に委ねる。
 */
import { taskDetailHref } from '@/app/(couple)/mypage/tasks/taskLinks';
import { UnreadBadge } from '@/components/chat/UnreadBadge';
import { InstallGuide } from '@/components/InstallGuide';
import { EmptyState } from '@/components/ui/EmptyState';
import { NoCaseNotice } from '@/components/ui/NoCaseNotice';
import { ReloadButton } from '@/components/ui/ReloadButton';
import { TaskStatusBadge } from '@/components/ui/StatusBadge';
import { requirePageUser } from '@/lib/auth/session';
import { UNSUBMITTED_TASK_STATUSES, type PartnerRole, type TaskStatus } from '@/lib/constants';
import { isEncrypted, readPii } from '@/lib/crypto';
import type { ReturnedRequest } from '@/lib/d1/returned-requests';
import { formatCoupleNames, formatDateJp, todayInJst } from '@/lib/format';
import { daysUntilWedding, nextActions, type IsoDate } from '@/lib/services/schedule';
import { relativeTaskDeadline } from '@/lib/task-display';
import Link from '@/components/Link';
export const metadata = { title: 'マイページ' };
const MAX_NEXT_ACTIONS = 3;
interface TaskRow {
  id: string;
  title: string;
  due_date: IsoDate;
  status: TaskStatus;
  display_order: number;
}
interface ProfileRow {
  partner_role: PartnerRole;
  full_name: string | null;
}
export default async function MyPage() {
  const user = await requirePageUser('couple');
  let local: Awaited<ReturnType<(typeof import('@/lib/d1/cases'))['caseRow']>> | null = null;
  let loadFailed = false;
  try {
    const { localDB } = await import('@/lib/d1/runtime');
    const { listCases, caseRow } = await import('@/lib/d1/cases');
    const db = await localDB();
    const id = (await listCases(db, user)).items[0]?.id;
    if (id) local = await caseRow(db, user, id);
  } catch (error) {
    // 読めなかったことを「案件がまだ無い」と取り違えさせない。
    console.error('[mypage] 案件を読み込めませんでした', error);
    loadFailed = true;
  }
  // RLS により couple には自分の案件しか見えない。複数ある場合は挙式日が近いものを主とする。
  const weddingCase = local;
  if (loadFailed) {
    return (
      <div role="alert" className="banner-error">
        <span>情報を読み込めませんでした。時間をおいて開き直してください。</span>
        <ReloadButton />
      </div>
    );
  }
  if (!weddingCase) {
    return <NoCaseNotice user={user} />;
  }
  // チャットの未読件数。補助表示なので、取れなくても画面は出す
  let chatUnread = 0;
  try {
    const { localDB } = await import('@/lib/d1/runtime');
    const { unreadCounts } = await import('@/lib/d1/messages');
    chatUnread = (await unreadCounts(await localDB(), user, [weddingCase.id]))[weddingCase.id] ?? 0;
  } catch {
    chatUnread = 0;
  }
  // 会場の360度写真（#414）。会場が未設定か写真が無ければ入口を出さない。補助表示なので失敗しても画面は出す
  // 演出（#417）は会場があれば出す（写真が無くても会場図で置ける）
  let hasVenueTour = false;
  let hasHall = false;
  // 席次は、プランナーから卓の配置が届くまで決められない。届く前は押せる見た目にしない
  let seatingReady = false;
  try {
    const { localDB } = await import('@/lib/d1/runtime');
    const { loadCaseTour } = await import('@/lib/d1/panoramas');
    const { loadCaseHallSize } = await import('@/lib/d1/halls');
    const { hasOfferedSeatingLayout } = await import('@/lib/d1/seating');
    const db = await localDB();
    const [tour, hall, offered] = await Promise.all([
      loadCaseTour(db, user, weddingCase.id),
      loadCaseHallSize(db, user, weddingCase.id),
      hasOfferedSeatingLayout(db, user, weddingCase.id),
    ]);
    hasVenueTour = tour !== null;
    hasHall = hall !== null;
    seatingReady = offered;
  } catch {
    hasVenueTour = false;
    hasHall = false;
    seatingReady = false;
  }
  // プランナーから差し戻された席次・演出。ベルを見落としても気づけるよう「次にやること」に並べる。補助表示なので失敗しても画面は出す
  let returned: ReturnedRequest[] = [];
  try {
    const { localDB } = await import('@/lib/d1/runtime');
    const { loadReturnedRequests } = await import('@/lib/d1/returned-requests');
    returned = await loadReturnedRequests(await localDB(), user, weddingCase.id);
  } catch {
    returned = [];
  }
  const weddingDate = weddingCase.wedding_date as IsoDate;
  // 「次にやること」と「これから提出する宿題」は同じ母集合から作る。
  // 6-8 の未提出判定（not_started／needs_fix。waived は対象外）に一本化することで、
  // 「0件」と表示しながら提出済みの宿題が並ぶ矛盾を防ぐ。
  // 提出済み（submitted）は新郎新婦の手を離れているので「次にやること」ではない。
  // 件数用の別クエリを持たないのは、母集合が二重定義になると同じ矛盾が再発するため。
  const [profileResult, taskResult] = [
    { data: local?.couple_profiles ?? [] },
    {
      data: (local?.case_tasks ?? []).filter((t) => UNSUBMITTED_TASK_STATUSES.includes(t.status)),
    },
  ];
  // 型レベル select パーサが解決できない。行の形は上の ProfileRow が正本。
  const profiles = (profileResult.data ?? []) as unknown as ProfileRow[];
  const coupleName = formatCoupleNames(
    profiles.map((p) => {
      // couple_profiles.full_name はアプリ側 AES-256-GCM の暗号化対象（5-3／13-1）
      const name = readPii(p.full_name);
      // 鍵未設定・改ざんで復号できなかった値は暗号文のまま返る。
      // 新郎新婦に暗号文を見せる意味はないので名前だけ落とし、カウントダウンは表示する。
      return {
        partnerRole: p.partner_role,
        fullName: isEncrypted(name) ? '' : name,
      };
    }),
  );
  const tasks = (taskResult.data ?? []) as TaskRow[];
  // 「最大3件」の切り出しはサービス層の nextActions() に寄せる（11章の単体テスト対象）。
  // nextActions は「未完了」で絞るが、渡す時点で未提出だけに揃えてあるので結果は変わらない。
  const taskActions = nextActions(
    tasks.map((t) => ({ ...t, dueDate: t.due_date, displayOrder: t.display_order })),
    MAX_NEXT_ACTIONS - returned.length,
  );
  const actionCount = returned.length + taskActions.length;
  const unsubmitted = tasks.length;
  const today = todayInJst();
  const remaining = daysUntilWedding(weddingDate, today);
  return (
    <div className="flex flex-col gap-[14px]">
      {/* 見た目上の画面名はヘッダーとナビで足りるので、見出し移動用に読み上げだけに置く */}
      <h1 className="sr-only">マイページ</h1>
      {/* 挙式カウントダウン */}
      <section className="card-hero" aria-label="挙式までの残り日数">
        {/* 不透明度で薄めるとトークンのコントラスト検証（QA-08）を外れるので、トークン色をそのまま使う */}
        <p className="text-body text-primary-dark">
          {coupleName && <>{coupleName}　</>}
          <span className="whitespace-nowrap">{formatDateJp(weddingDate)}</span>
        </p>
        {remaining > 0 ? (
          <p className="mt-1 flex items-baseline gap-1 text-primary-darker">
            <span className="text-body">挙式まであと</span>
            <span className="text-hero font-bold">{remaining}</span>
            <span className="text-base font-bold">日</span>
          </p>
        ) : remaining === 0 ? (
          <p className="mt-1 text-title font-bold text-primary-darker">いよいよ挙式当日です</p>
        ) : (
          <p className="mt-1 text-title font-bold text-primary-darker">
            ご結婚おめでとうございます
          </p>
        )}
      </section>

      {/* 次にやること（最大3件） */}
      <section>
        <h2 className="section-head mb-2">次にやること</h2>
        {actionCount === 0 && weddingCase.case_tasks.length === 0 ? (
          <div className="card flex flex-col gap-2 text-body text-text-primary">
            <p>これからの流れです。</p>
            <ol className="list-decimal pl-5">
              <li>プランナーから「やること」が届きます</li>
              <li>内容を入力して提出します</li>
              <li>プランナーが確認します。直してほしいときはお知らせします</li>
            </ol>
          </div>
        ) : actionCount === 0 ? (
          <EmptyState
            message={
              remaining < 0
                ? 'いまお願いしているやることはありません。ご結婚、おめでとうございます。'
                : 'いまお願いしているやることはありません。ゆっくり準備を進めましょう。'
            }
          />
        ) : (
          <ul className="flex flex-col gap-[10px]">
            {returned.map((request) => (
              <li key={request.kind}>
                <Link
                  href={request.href}
                  prefetch={false}
                  className="flex items-center gap-3 rounded-card bg-field-filled-bg px-4 py-[13px]"
                >
                  <span className="min-w-0 flex-1">
                    <span className="mb-1 block">
                      <TaskStatusBadge status="needs_fix" audience="couple" />
                    </span>
                    <span className="block text-base text-text-primary">{request.title}</span>
                    {request.feedback && (
                      <span className="mt-1 block text-body text-text-muted">
                        プランナーから: {request.feedback}
                      </span>
                    )}
                  </span>
                  <ChevronRight />
                </Link>
              </li>
            ))}
            {taskActions.map((task) => {
              const relativeDeadline = relativeTaskDeadline(task.due_date, today, task.status);
              return (
                <li key={task.id}>
                  <Link
                    href={taskDetailHref(task.id, 'home')}
                    prefetch={false}
                    className="flex items-center gap-3 rounded-card bg-field-filled-bg px-4 py-[13px]"
                  >
                    <span className="min-w-0 flex-1">
                      {/* 差し戻しはいちばん急ぐので、色だけに頼らず文字つきのバッジで示す */}
                      {task.status === 'needs_fix' && (
                        <span className="mb-1 block">
                          <TaskStatusBadge status={task.status} audience="couple" />
                        </span>
                      )}
                      <span className="block text-body text-text-muted">
                        {formatDateJp(task.due_date)}まで
                        {relativeDeadline && (
                          <span className="inline-block">（{relativeDeadline}）</span>
                        )}
                      </span>
                      <span className="block text-base text-text-primary">{task.title}</span>
                    </span>
                    <ChevronRight />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/*
        主ボタンは「次にやること」のすぐ後に置き、スマホでも最初の1画面（下部ナビより上）に入れる（Issue #343）。
        未提出件数（4-3 M01）は別カードにせずボタンの中に出す。件数だけを淡々と示し、遅れを責める配色・文言にしない。
      */}
      <Link href="/mypage/tasks" prefetch={false} className="btn-primary mt-1 block text-center">
        やること・提出物を見る
        {unsubmitted > 0 && <span className="inline-block">（未提出 全{unsubmitted}件）</span>}
      </Link>

      {/*
        準備の流れ・チャットは下部ナビ、お知らせはヘッダーのベルから開けるので、ここに同じボタンを並べない。
        ただしチャットの未読は下部ナビに出ないため、未読があるときだけ知らせる。
      */}
      {chatUnread > 0 && (
        <Link
          href="/mypage/chat"
          prefetch={false}
          className="card flex items-center gap-3 text-base text-text-primary"
        >
          <span className="min-w-0 flex-1">プランナーから新しいメッセージがあります</span>
          <UnreadBadge count={chatUnread} />
          <ChevronRight />
        </Link>
      )}

      <Link
        href="/mypage/guests"
        prefetch={false}
        className="card flex items-center gap-3 text-base text-text-primary"
      >
        <span className="min-w-0 flex-1">ゲストの出欠</span>
        <ChevronRight />
      </Link>

      {seatingReady ? (
        <Link
          href="/mypage/seating"
          prefetch={false}
          className="card flex items-center gap-3 text-base text-text-primary"
        >
          <span className="min-w-0 flex-1">席次</span>
          <ChevronRight />
        </Link>
      ) : (
        <div className="card flex flex-col gap-1 text-base text-text-muted">
          <span>席次</span>
          <span className="text-label">プランナーから卓の配置が届くと決められます</span>
        </div>
      )}

      {hasVenueTour && (
        <Link
          href="/mypage/venue"
          prefetch={false}
          className="card flex items-center gap-3 text-base text-text-primary"
        >
          <span className="min-w-0 flex-1">会場を見る（360度）</span>
          <ChevronRight />
        </Link>
      )}

      {hasHall && (
        <Link
          href="/mypage/stage"
          prefetch={false}
          className="card flex items-center gap-3 text-base text-text-primary"
        >
          <span className="min-w-0 flex-1">演出（入場ルート・装花など）</span>
          <ChevronRight />
        </Link>
      )}

      <InstallGuide />

      {/* AIに質問・よくある質問は下部ナビの「その他」にもある */}
      <nav aria-label="そのほかのメニュー" className="flex flex-wrap justify-center gap-2">
        <Link href="/mypage/ai" prefetch={false} className="btn-ghost">
          AIに質問
        </Link>
        <Link href="/mypage/faq" prefetch={false} className="btn-ghost">
          よくある質問
        </Link>
      </nav>
    </div>
  );
}
/** Tabler Icons の chevron-right。 */
function ChevronRight() {
  return (
    <svg
      aria-hidden
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0 text-text-muted"
    >
      <path d="M9 6l6 6l-6 6" />
    </svg>
  );
}
