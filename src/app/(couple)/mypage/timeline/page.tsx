/**
 * M04 準備タイムライン表示（couple）。
 *
 * 対象案件の絞り込みは付録A の RLS に委ねる。
 */
import {
  TimelineCalendar,
  type TimelineRow,
} from '@/app/(couple)/mypage/timeline/TimelineCalendar';
import { taskDetailHref } from '@/app/(couple)/mypage/tasks/taskLinks';
import { EmptyState } from '@/components/ui/EmptyState';
import { requirePageUser } from '@/lib/auth/session';
import { LIST_PAGE_SIZE, type TaskStatus } from '@/lib/constants';
import { formatDateJp, todayInJst } from '@/lib/format';
import { resolvePage } from '@/lib/pagination';
import { isoDate } from '@/lib/validation';
import { phaseNameFor, type IsoDate } from '@/lib/services/schedule';
import Link from 'next/link';

export const metadata = { title: '準備の流れ' };

interface TimelineData {
  tasks: TimelineRow[];
  weddingDate: IsoDate | null;
}

interface PhaseGroup {
  phase: string;
  items: TimelineRow[];
}

/**
 * due_date 昇順で並んだ行を phase_name ごとにまとめる。
 * 連続する同じ見出しだけをまとめ、時系列順を保つ。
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
          phase_name: task.phase_name ?? phaseNameFor(weddingDate, task.due_date as IsoDate),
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
              ? 'rounded-lg bg-surface px-3 py-2 text-center text-body font-bold text-primary shadow-sm'
              : 'rounded-lg px-3 py-2 text-center text-body text-text-secondary'
          }
        >
          一覧
        </Link>
        <Link
          href={`/mypage/timeline?view=calendar&date=${selectedDate}`}
          aria-current={view === 'calendar' ? 'page' : undefined}
          className={
            view === 'calendar'
              ? 'rounded-lg bg-surface px-3 py-2 text-center text-body font-bold text-primary shadow-sm'
              : 'rounded-lg px-3 py-2 text-center text-body text-text-secondary'
          }
        >
          カレンダー
        </Link>
      </nav>

      {view === 'calendar' ? (
        <TimelineCalendar
          tasks={data.tasks}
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
                  <h2 className="mb-2 text-body font-bold text-primary-dark">{group.phase}</h2>
                  <ol className="flex flex-col gap-[10px] border-l-2 border-border-light pl-4">
                    {group.items.map((item) => (
                      <li key={item.id} className="card">
                        <p className="text-body text-text-muted">{formatDateJp(item.due_date)}</p>
                        <p className="text-base text-text-primary">{item.title}</p>
                        {item.description && (
                          <p className="mt-1 whitespace-pre-wrap text-body text-text-secondary">
                            {item.description}
                          </p>
                        )}
                        <Link href={taskDetailHref(item.id, 'timeline')} className="btn-ghost mt-2">
                          関連するやることを見る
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
