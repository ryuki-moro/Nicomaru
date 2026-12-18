/**
 * D01 今日の作業。確認待ちの提出物と、期限の近いやることを上位数件だけ並べる。
 * 行を押すと、その提出物の確認画面・その案件のやること表へ移る。
 */
import Link from '@/components/Link';

import { formatDate, todayInJst } from '@/lib/format';
import { ChevronRight } from './cards';

interface WorkItem {
  /** 行のキー（提出物・やることの id） */
  key: string;
  href: string;
  title: string;
  caseCode: string;
  coupleName: string;
  dueDate: string;
}

export function TodayWork({
  pendingReviews,
  pendingReviewCount,
  dueTasks,
  unsubmittedCount,
}: {
  pendingReviews: WorkItem[];
  pendingReviewCount: number;
  dueTasks: WorkItem[];
  unsubmittedCount: number;
}) {
  return (
    <section className="mt-6">
      <h2 className="section-head">今日の作業</h2>
      <div className="mt-2 grid gap-3 lg:grid-cols-2">
        <WorkList
          heading="確認待ちの提出物"
          items={pendingReviews}
          empty="確認待ちの提出物はありません。"
          moreHref="/submissions"
          moreLabel={`提出物確認で全${pendingReviewCount}件を見る`}
          showMore={pendingReviewCount > pendingReviews.length}
        />
        <WorkList
          id="due-tasks"
          heading="期限が近いやること"
          items={dueTasks}
          empty="出してもらうやることはありません。"
          moreHref="/cases"
          moreLabel={`案件一覧へ（未提出は全${unsubmittedCount}件）`}
          showMore={unsubmittedCount > dueTasks.length}
        />
      </div>
    </section>
  );
}

function WorkList({
  id,
  heading,
  items,
  empty,
  moreHref,
  moreLabel,
  showMore,
}: {
  id?: string;
  heading: string;
  items: WorkItem[];
  empty: string;
  moreHref: string;
  moreLabel: string;
  showMore: boolean;
}) {
  const today = todayInJst();
  return (
    <div id={id} className="scroll-mt-4">
      <h3 className="text-body font-bold text-text-primary">{heading}</h3>
      {items.length === 0 ? (
        <p className="card mt-1 text-body text-text-muted">{empty}</p>
      ) : (
        <ul className="mt-1 overflow-hidden rounded-card border border-border-light bg-surface">
          {items.map((item) => (
            <li key={item.key} className="border-b border-border-light last:border-b-0">
              <Link
                href={item.href}
                prefetch={false}
                className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-field-filled-bg"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-body font-bold text-text-primary">{item.title}</span>
                  <span className="block text-caption text-text-muted">
                    {item.coupleName || item.caseCode}・{item.caseCode}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block whitespace-nowrap text-label">
                    {formatDate(item.dueDate)}
                  </span>
                  {/* 色だけに頼らず文字でも期限切れを示す */}
                  {item.dueDate < today && (
                    <span className="badge-danger whitespace-nowrap">期限切れ</span>
                  )}
                </span>
                <ChevronRight />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {showMore && (
        <Link href={moreHref} prefetch={false} className="btn-ghost mt-2 inline-block">
          {moreLabel}
        </Link>
      )}
    </div>
  );
}
