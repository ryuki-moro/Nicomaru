import { taskDetailHref } from '@/app/(couple)/mypage/tasks/taskLinks';
import { TaskStatusBadge } from '@/components/ui/StatusBadge';
import { formatDateJp } from '@/lib/format';
import { UNSUBMITTED_TASK_STATUSES, type TaskStatus } from '@/lib/constants';
import { daysUntilWedding, type IsoDate } from '@/lib/services/schedule';
import Link from 'next/link';

export interface TimelineRow {
  id: string;
  title: string;
  description: string | null;
  due_date: IsoDate;
  phase_name: string | null;
  status: TaskStatus;
}

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

/**
 * 日付の点の色。やること一覧（M02）の状態バッジ（StatusBadge の TASK_TONE）と同じ意味の色にそろえる。
 * 未着手のバッジは白地で点にすると見えないため、点だけ primary にする。
 * 期限を過ぎても色は変えない（4-3 M01: 遅れを責める配色にしない）。
 */
const DOT_TONE: Record<TaskStatus, string> = {
  needs_fix: 'bg-danger',
  not_started: 'bg-primary',
  submitted: 'bg-warning-text',
  confirmed: 'bg-success-text',
  waived: 'bg-border-mid',
};

/** 点は最大3つ。4件以上あるときは、手を動かす必要があるものから先に出す。 */
const DOT_ORDER: readonly TaskStatus[] = [
  'needs_fix',
  'not_started',
  'submitted',
  'confirmed',
  'waived',
];

function asIsoDate(year: number, month: number, day: number): IsoDate {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` as IsoDate;
}

function weekday(date: IsoDate): string {
  const [year, month, day] = date.split('-').map(Number);
  return WEEKDAYS[new Date(year, month - 1, day).getDay()];
}

export function TimelineCalendar({
  tasks,
  weddingDate,
  selectedDate,
  today,
}: {
  tasks: TimelineRow[];
  weddingDate: IsoDate | null;
  selectedDate: IsoDate;
  today: IsoDate;
}) {
  const [year, month] = selectedDate.split('-').map(Number);
  const firstWeekday = new Date(year, month - 1, 1).getDay();
  const daysInMonth = new Date(year, month, 0).getDate();
  const rowCount = Math.ceil((firstWeekday + daysInMonth) / 7);
  const gridStart = new Date(year, month - 1, 1 - firstWeekday);
  const statusesByDate = new Map<string, TaskStatus[]>();
  for (const task of tasks) {
    const statuses = statusesByDate.get(task.due_date) ?? [];
    statuses.push(task.status);
    statusesByDate.set(task.due_date, statuses);
  }
  const selectedTasks = tasks.filter((task) => task.due_date === selectedDate);
  const nextTask = tasks.find(
    (task) => task.due_date > selectedDate && UNSUBMITTED_TASK_STATUSES.includes(task.status),
  );
  function dateHref(date: IsoDate) {
    return `/mypage/timeline?view=calendar&date=${date}`;
  }

  const previousMonthDate =
    month === 1 ? asIsoDate(year - 1, 12, 1) : asIsoDate(year, month - 1, 1);
  const nextMonthDate = month === 12 ? asIsoDate(year + 1, 1, 1) : asIsoDate(year, month + 1, 1);

  return (
    <section aria-label="月間カレンダー" className="flex flex-col gap-4">
      {weddingDate && (
        <div className="rounded-2xl bg-hero-bg px-4 py-3">
          <p className="text-label text-primary-dark">挙式日</p>
          <p className="mt-1 text-base font-bold text-primary-dark">{formatDateJp(weddingDate)}</p>
        </div>
      )}

      <div className="card">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-text-primary">
            {year}年{month}月
          </h2>
          <div className="flex items-center gap-2">
            <Link
              href={dateHref(today)}
              prefetch={false}
              replace
              scroll={false}
              className="btn-ghost px-3 py-1"
            >
              今日
            </Link>
            <Link
              href={dateHref(previousMonthDate)}
              prefetch={false}
              replace
              scroll={false}
              aria-label="前の月"
              className="btn-ghost px-3 py-1"
            >
              ‹
            </Link>
            <Link
              href={dateHref(nextMonthDate)}
              prefetch={false}
              replace
              scroll={false}
              aria-label="次の月"
              className="btn-ghost px-3 py-1"
            >
              ›
            </Link>
          </div>
        </div>

        {/*
          日付は普通のリンクの並びにする。role="grid" にすると矢印キーで日を移る操作が期待されるが、
          ここでは Tab で順に移るだけなので、宣言と操作を一致させるため表の役割は付けない。
          曜日はリンクの読み上げ名に含めるので、見出し行は読み上げから外す。
        */}
        <div aria-label={`${year}年${month}月`} role="group">
          <div aria-hidden="true" className="grid grid-cols-7">
            {WEEKDAYS.map((day, index) => (
              <div
                key={day}
                className={`py-2 text-center text-label ${index === 0 ? 'text-danger' : 'text-text-muted'}`}
              >
                {day}
              </div>
            ))}
          </div>
          {Array.from({ length: rowCount }, (_, weekIndex) => (
            <div key={weekIndex} className="grid grid-cols-7">
              {WEEKDAYS.map((_, dayIndex) => {
                const date = new Date(
                  gridStart.getFullYear(),
                  gridStart.getMonth(),
                  gridStart.getDate() + weekIndex * 7 + dayIndex,
                );
                const dateKey = asIsoDate(date.getFullYear(), date.getMonth() + 1, date.getDate());
                const isCurrentMonth = date.getMonth() === month - 1;
                const isSelected = dateKey === selectedDate;
                const isToday = dateKey === today;
                const statuses = statusesByDate.get(dateKey) ?? [];
                const needsFix = statuses.filter((status) => status === 'needs_fix').length;
                const dots = DOT_ORDER.flatMap((tone) =>
                  statuses.filter((status) => status === tone),
                ).slice(0, 3);
                const isWedding = dateKey === weddingDate;
                const label = [
                  `${formatDateJp(dateKey)}（${weekday(dateKey)}）`,
                  statuses.length ? `やること${statuses.length}件` : '',
                  needsFix ? `うち不備あり${needsFix}件` : '',
                  isWedding ? '挙式日' : '',
                  isSelected ? '選択中' : '',
                ]
                  .filter(Boolean)
                  .join('、');
                return (
                  <Link
                    key={dateKey}
                    href={dateHref(dateKey)}
                    prefetch={false}
                    replace
                    scroll={false}
                    aria-label={label}
                    aria-current={isToday ? 'date' : undefined}
                    className={[
                      'relative flex h-14 w-full flex-col items-center justify-center rounded-xl text-body',
                      isSelected ? 'bg-hero-bg font-bold text-primary-dark' : '',
                      isToday && !isSelected ? 'ring-1 ring-inset ring-primary' : '',
                      !isCurrentMonth ? 'text-text-muted' : 'text-text-primary',
                    ].join(' ')}
                  >
                    {dots.length > 0 && (
                      <span aria-hidden="true" className="absolute top-1 flex gap-0.5">
                        {dots.map((status, index) => (
                          <span
                            key={index}
                            className={`size-1.5 rounded-full ${DOT_TONE[status]}`}
                          />
                        ))}
                      </span>
                    )}
                    <span>{date.getDate()}</span>
                    {isWedding && (
                      <span aria-hidden="true" className="text-caption font-bold text-primary">
                        挙式
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h2 className="text-body font-bold text-text-primary">
            {formatDateJp(selectedDate)}（{weekday(selectedDate)}）
          </h2>
          <span className="text-label text-text-secondary">やること {selectedTasks.length}件</span>
        </div>
        {selectedTasks.length ? (
          <ul className="flex flex-col gap-[10px]">
            {selectedTasks.map((task) => (
              <li key={task.id} className="card">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-base text-text-primary">{task.title}</p>
                  <TaskStatusBadge status={task.status} />
                </div>
                <p className="mt-1 text-label text-text-muted">
                  期限 {formatDateJp(task.due_date)}
                </p>
                <Link
                  href={taskDetailHref(task.id, { calendarDate: selectedDate })}
                  prefetch={false}
                  className="btn-ghost mt-2"
                >
                  やることの詳細を見る
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="card text-body text-text-secondary">
            この日が期限のやることはありません。
          </div>
        )}
      </div>

      {!selectedTasks.length && nextTask && (
        <Link
          href={dateHref(nextTask.due_date)}
          prefetch={false}
          replace
          scroll={false}
          className="card flex items-center gap-3 text-left"
        >
          <span className="text-base font-bold text-primary">
            {Number(nextTask.due_date.slice(5, 7))}月{Number(nextTask.due_date.slice(8, 10))}日
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-label text-text-muted">次の期限</span>
            <span className="block truncate text-body text-text-primary">
              {nextTask.title}
              {(statusesByDate.get(nextTask.due_date)?.length ?? 0) > 1 &&
                ` · ほか${(statusesByDate.get(nextTask.due_date)?.length ?? 1) - 1}件`}
            </span>
          </span>
          <span aria-hidden="true" className="text-text-muted">
            ›
          </span>
        </Link>
      )}

      {weddingDate && weddingDate >= today && (
        <p className="text-label text-text-muted">
          挙式まであと{daysUntilWedding(weddingDate, today)}日
        </p>
      )}
    </section>
  );
}
