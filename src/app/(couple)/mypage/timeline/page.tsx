/**
 * M04 準備タイムライン表示（couple）。
 *
 * 正本: 基本設計書 Version 1.2 4-3「M04 準備タイムライン表示」。
 *   - 時系列タイムライン（縦スクロール）。タスク名・予定期日・関連宿題を表示する。
 *   - リスクスコアは非表示。「関連宿題を見る」で M03 へ。
 *   - phase_name（例：3か月前・1か月前・直前）で見出しをまとめる。値は期限と挙式日から
 *     サービス層の phaseNameFor() で毎回決める（保存済みの値は使わない。見出しの修正を既存データにも反映するため）。
 *
 * 設計書の一覧表示に加え、?view=calendar で期限の月表示（TimelineCalendar）に切り替えられる。
 * 月表示は表示件数で区切らず、案件のやることを全件から日付で引く。
 *
 * 対象案件の絞り込みは付録A の RLS に委ねる。
 */
import {
  TimelineCalendar,
  type TimelineRow,
} from '@/app/(couple)/mypage/timeline/TimelineCalendar';
import { taskDetailHref } from '@/app/(couple)/mypage/tasks/taskLinks';
import { EmptyState } from '@/components/ui/EmptyState';
import { TaskStatusBadge } from '@/components/ui/StatusBadge';
import { requirePageUser } from '@/lib/auth/session';
import { LIST_PAGE_SIZE, TASK_STATUSES_EXCLUDED_FROM_ALL, type TaskStatus } from '@/lib/constants';
import { formatDateJp, todayInJst } from '@/lib/format';
import { resolvePage } from '@/lib/pagination';
import { isoDate } from '@/lib/validation';
import { phaseNameFor, type IsoDate } from '@/lib/services/schedule';
import Link from '@/components/Link';

export const metadata = { title: '準備の流れ' };

interface TimelineData {
  tasks: TimelineRow[];
  weddingDate: IsoDate | null;
}

interface PhaseGroup {
  phase: string;
  items: TimelineRow[];
}

/** 済んだもの（確認済・対応不要）。やること一覧の「済んだもの」と同じ範囲 */
const isFinished = (row: TimelineRow) => row.status === 'confirmed' || row.status === 'waived';
/** 「3件中1件済」に、確認待ちの提出済みも添える（提出済みの隣で「0件済」だけだと食い違って見えるため）。 */
const progressLabel = (items: TimelineRow[]) => {
  const submitted = items.filter((row) => row.status === 'submitted').length;
  return `${items.length}件中${items.filter(isFinished).length}件済${submitted ? `・${submitted}件は確認待ち` : ''}`;
};

/**
 * due_date 昇順で並んだ行を phase_name ごとにまとめる。
 * 並び替えはせず「先頭から連続する同じ見出しをまとめる」だけにして、
 * 時系列（due_date 昇順）が見出しの都合で崩れないようにする。
 */
function groupByPhase(rows: readonly TimelineRow[]): PhaseGroup[] {
  const groups: PhaseGroup[] = [];
  for (const row of rows) {
    const phase = row.phase_name ?? 'これから';
    const last = groups[groups.length - 1];
    if (last && last.phase === phase) last.items.push(row);
    else groups.push({ phase, items: [row] });
  }
  return groups;
}

async function loadD1Timeline(): Promise<{ data: TimelineData | null; error: boolean }> {
  const user = await requirePageUser('couple');
  const { localDB } = await import('@/lib/d1/runtime');
  const { listCases, caseRow } = await import('@/lib/d1/cases');
  try {
    const db = await localDB();
    const id = (await listCases(db, user)).items[0]?.id;
    if (!id) return { data: { tasks: [], weddingDate: null }, error: false };
    const row = await caseRow(db, user, id);
    const weddingDate = row.wedding_date as IsoDate;
    return {
      data: {
        weddingDate,
        tasks: row.case_tasks.map((task) => ({
          id: task.id,
          title: task.title,
          description: task.description,
          due_date: task.due_date as IsoDate,
          phase_name: phaseNameFor(weddingDate, task.due_date as IsoDate),
          status: task.status as TaskStatus,
        })),
      },
      error: false,
    };
  } catch (error) {
    console.error('[timeline] D1の読み込みに失敗しました', error);
    return { data: null, error: true };
  }
}

export default async function TimelinePage({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string | string[];
    view?: string | string[];
    date?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const page = resolvePage(params.page);
  const view = params.view === 'calendar' ? 'calendar' : 'timeline';
  const today = todayInJst() as IsoDate;
  const rawDate = typeof params.date === 'string' ? params.date : undefined;
  const selectedDate = rawDate && isoDate.safeParse(rawDate).success ? (rawDate as IsoDate) : today;
  const { data, error } = await loadD1Timeline();
  if (error || !data) {
    return (
      <div role="alert" className="banner-error">
        <span>準備の流れを読み込めませんでした。時間をおいて開き直してください。</span>
      </div>
    );
  }

  const pageTasks = data.tasks.slice((page - 1) * LIST_PAGE_SIZE, page * LIST_PAGE_SIZE);
  const hasNext = data.tasks.length > page * LIST_PAGE_SIZE;
  const groups = groupByPhase(pageTasks);

  return (
    <div>
      <h1 className="page-title mb-3">準備の流れ</h1>

      <nav
        aria-label="表示方法"
        className="mb-4 grid grid-cols-2 rounded-xl bg-field-filled-bg p-1"
      >
        <Link
          href="/mypage/timeline"
          aria-current={view === 'timeline' ? 'page' : undefined}
          className={
            view === 'timeline'
              ? 'flex min-h-[44px] items-center justify-center rounded-lg bg-surface px-3 py-2 text-center text-body font-bold text-primary shadow-sm'
              : 'flex min-h-[44px] items-center justify-center rounded-lg px-3 py-2 text-center text-body text-text-secondary'
          }
        >
          一覧
        </Link>
        <Link
          href={`/mypage/timeline?view=calendar&date=${selectedDate}`}
          aria-current={view === 'calendar' ? 'page' : undefined}
          className={
            view === 'calendar'
              ? 'flex min-h-[44px] items-center justify-center rounded-lg bg-surface px-3 py-2 text-center text-body font-bold text-primary shadow-sm'
              : 'flex min-h-[44px] items-center justify-center rounded-lg px-3 py-2 text-center text-body text-text-secondary'
          }
        >
          カレンダー
        </Link>
      </nav>

      {view === 'calendar' ? (
        <TimelineCalendar
          // やること一覧（M02）の「すべて」と同じく、対応不要は期限の表示から外す
          tasks={data.tasks.filter(
            (task) => !TASK_STATUSES_EXCLUDED_FROM_ALL.includes(task.status),
          )}
          weddingDate={data.weddingDate}
          selectedDate={selectedDate}
          today={today}
        />
      ) : (
        <>
          {groups.length === 0 ? (
            <EmptyState
              message={
                page > 1
                  ? 'これ以上の項目はありません。'
                  : 'タイムラインはまだ作成されていません。担当プランナーが準備中です。'
              }
            />
          ) : (
            <div className="flex flex-col gap-5">
              {groups.map((group) => (
                <section key={group.phase}>
                  <h2 className="mb-2 flex flex-wrap items-baseline gap-x-2 text-body font-bold text-primary-dark">
                    {group.phase}
                    <span className="text-label font-normal text-text-secondary">
                      {progressLabel(group.items)}
                    </span>
                  </h2>
                  {/* 縦線で時系列であることを示す */}
                  <ol className="flex flex-col gap-[10px] border-l-2 border-border-light pl-4">
                    {group.items.map((item) => (
                      <li key={item.id}>
                        <Link
                          href={taskDetailHref(item.id, 'timeline')}
                          className="card flex items-center gap-3"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="flex items-start gap-2">
                              <span className="min-w-0 flex-1 break-words text-base text-text-primary">
                                {item.title}
                              </span>
                              <span className="shrink-0">
                                <TaskStatusBadge status={item.status} audience="couple" />
                              </span>
                            </span>
                            <span className="mt-1 block text-label text-text-muted">
                              {formatDateJp(item.due_date)}
                            </span>
                            {item.description && (
                              <span className="mt-1 block whitespace-pre-wrap text-body text-text-secondary">
                                {item.description}
                              </span>
                            )}
                          </span>
                          <span aria-hidden="true" className="text-text-muted">
                            ›
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ol>
                </section>
              ))}
            </div>
          )}

          {(page > 1 || hasNext) && (
            <nav aria-label="ページ送り" className="mt-4 flex items-center justify-between">
              {page > 1 ? (
                <Link
                  href={page - 1 === 1 ? '/mypage/timeline' : `/mypage/timeline?page=${page - 1}`}
                  className="btn-ghost"
                >
                  前の50件
                </Link>
              ) : (
                <span />
              )}
              <span className="text-caption text-text-muted">{page} ページ目</span>
              {hasNext && (
                <Link href={`/mypage/timeline?page=${page + 1}`} className="btn-ghost">
                  次の50件
                </Link>
              )}
            </nav>
          )}
        </>
      )}
    </div>
  );
}
