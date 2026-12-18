/**
 * M02 宿題・提出物一覧（couple）。
 *
 * 正本: 基本設計書 Version 1.2 4-3「M02 宿題・提出物一覧」。
 *   - 状態フィルタは constants.TASK_FILTER_TABS の「未提出」「修正のお願い」「確認待ち」「済んだもの」。
 *     既定は「未提出」（未着手・修正のお願い）。提出済みは「確認待ち」、確認済と対応不要は「済んだもの」で見る（#346）。
 *   - 0件の絞り込みは出さない（既定の「未提出」と、いま開いているものは除く）。
 *   - カードは「名前／期限・状態」の2行。回答方法は M03（詳細）に出す。
 *   - 並びは ORDER BY due_date, display_order, id。
 *   - 行タップで M03 へ。
 *
 * 「自分の案件だけ」の絞り込みは付録A の RLS が担保するため、ここでは case_id を指定しない。
 */
import { TaskFilterTabs } from '@/app/(couple)/mypage/tasks/TaskFilterTabs';
import { taskDetailHref, taskListHref } from '@/app/(couple)/mypage/tasks/taskLinks';
import { EmptyState } from '@/components/ui/EmptyState';
import { TaskStatusBadge } from '@/components/ui/StatusBadge';
import { requirePageUser } from '@/lib/auth/session';
import {
  LIST_PAGE_SIZE,
  TASK_FILTER_TABS,
  type SubmissionFormat,
  type TaskStatus,
} from '@/lib/constants';
import { localDB } from '@/lib/d1/runtime';
import { taskList, taskRow, taskStatusCounts } from '@/lib/d1/tasks';
import { formatDateJp, todayInJst } from '@/lib/format';
import { resolvePage } from '@/lib/pagination';
import { daysBetween, type IsoDate } from '@/lib/services/schedule';
import { relativeTaskDeadline, taskTabCount } from '@/lib/task-display';
import { isUuid } from '@/lib/uuid';
import Link from '@/components/Link';
export const metadata = { title: 'やること・提出物' };
/** 期限が近い行だけ日付を warning-text にする。 */
const DUE_SOON_DAYS = 7;
interface TaskRow {
  id: string;
  title: string;
  due_date: IsoDate;
  status: TaskStatus;
  submission_format: SubmissionFormat;
}
/** ?tab= を TASK_FILTER_TABS のキーへ解決する。未知の値は既定タブへ寄せる。 */
function resolveTab(raw: string | undefined) {
  return TASK_FILTER_TABS.find((tab) => tab.key === raw) ?? TASK_FILTER_TABS[0];
}
async function submittedD1Notice(taskId: string | undefined): Promise<string | null> {
  if (!isUuid(taskId)) return null;
  const user = await requirePageUser('couple');
  try {
    const task = await taskRow(await localDB(), user, taskId);
    if (task.status !== 'submitted') return null;
    return task.submission_format === 'none'
      ? `『${task.title}』の確認をプランナーに伝えました。`
      : `『${task.title}』を提出しました。プランナーの確認をお待ちください。`;
  } catch (error) {
    if (error && typeof error === 'object' && 'status' in error && error.status === 404)
      return null;
    throw error;
  }
}
export default async function TaskListPage({
  searchParams,
}: {
  searchParams: Promise<{
    tab?: string;
    page?: string | string[];
    submitted?: string;
  }>;
}) {
  const query = await searchParams;
  const tab = resolveTab(query.tab);
  const page = resolvePage(query.page);
  const notice = await submittedD1Notice(query.submitted);
  const statuses: readonly TaskStatus[] = tab.statuses;
  // 既定の表示件数は50件、以降はページング（4-3 一覧画面共通）。
  // 1件多く取り、次ページの有無を件数の追加問い合わせなしで判定する。
  const from = (page - 1) * LIST_PAGE_SIZE;
  const user = await requirePageUser('couple');
  const { data, error } = {
    data: await taskList(await localDB(), user, statuses, from),
    error: null,
  };
  const statusCounts = await taskStatusCounts(await localDB(), user);
  const tabCounts = Object.fromEntries(
    TASK_FILTER_TABS.map((t) => [t.key, taskTabCount(t.statuses, statusCounts, [])]),
  );
  const fetched = (data ?? []) as TaskRow[];
  const hasNext = fetched.length > LIST_PAGE_SIZE;
  const tasks = fetched.slice(0, LIST_PAGE_SIZE);
  const today = todayInJst();
  return (
    <div>
      <h1 className="page-title mb-3">やること・提出物</h1>
      {notice && (
        <div role="status" className="banner-info mb-3">
          <span>{notice}</span>
        </div>
      )}
      <TaskFilterTabs current={tab.key} counts={tabCounts} />

      {error ? (
        <div role="alert" className="banner-error">
          <span>一覧を読み込めませんでした。時間をおいて開き直してください。</span>
        </div>
      ) : tasks.length === 0 ? (
        <EmptyState
          message={
            page > 1
              ? 'これ以上のやることはありません。'
              : 'このタブに表示するやることはありません。'
          }
        />
      ) : (
        <ul className="flex flex-col gap-[10px]">
          {tasks.map((task) => {
            const relativeDeadline = relativeTaskDeadline(task.due_date, today, task.status);
            const daysLeft = daysBetween(task.due_date, today);
            const dueSoon =
              task.status !== 'confirmed' && task.status !== 'waived' && daysLeft <= DUE_SOON_DAYS;
            return (
              <li key={task.id}>
                {/* いまのタブ・ページを詳細へ渡し、「戻る」で同じ一覧へ戻す（#301） */}
                <Link
                  href={taskDetailHref(task.id, { tab: tab.key, page })}
                  className="card flex items-center gap-3"
                >
                  <span className="min-w-0 flex-1">
                    {/* 1行目に名前と状態バッジ、2行目に期限を置く（#346）。バッジを期限の行や
                        カードの右端に置くと、スマホ幅で期限が折り返して3行になる */}
                    <span className="flex items-start gap-2">
                      <span className="min-w-0 flex-1 break-words text-base text-text-primary">
                        {task.title}
                      </span>
                      <span className="shrink-0">
                        <TaskStatusBadge status={task.status} audience="couple" />
                      </span>
                    </span>
                    {/* 期限・残り日数・ラベルはそれぞれ途中で改行させず、折り返すときはかたまりの
                        境目でだけ折り返す。期限と残り日数を1かたまりにすると、スマホ幅では列より広く
                        なって右の矢印の下へはみ出す。かっこは半角幅（halt）で組んで幅を抑える。
                        期限が近いことは色だけに頼らず、太字と文字つきのラベルでも示す */}
                    <span
                      className={`mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-label ${dueSoon ? 'font-bold text-warning-text' : 'text-text-muted'}`}
                    >
                      <span className="min-w-0 [font-feature-settings:'halt']">
                        <span className="whitespace-nowrap">{formatDateJp(task.due_date)}まで</span>
                        {relativeDeadline && (
                          <span className="whitespace-nowrap">（{relativeDeadline}）</span>
                        )}
                      </span>
                      {dueSoon && daysLeft >= 0 && (
                        <span className="badge-warning whitespace-nowrap font-normal">
                          期限が近い
                        </span>
                      )}
                    </span>
                  </span>
                  <ChevronRight />
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {(page > 1 || hasNext) && (
        <nav aria-label="ページ送り" className="mt-4 flex items-center justify-between">
          {page > 1 ? (
            <Link href={taskListHref({ tab: tab.key, page: page - 1 })} className="btn-ghost">
              前の50件
            </Link>
          ) : (
            <span />
          )}
          <span className="text-caption text-text-muted">{page} ページ目</span>
          {hasNext && (
            <Link href={taskListHref({ tab: tab.key, page: page + 1 })} className="btn-ghost">
              次の50件
            </Link>
          )}
        </nav>
      )}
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
