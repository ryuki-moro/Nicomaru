/**
 * チャット一覧（planner／admin、#865）。担当案件のチャットを、最後の発言が新しい順に並べる。
 * 行を押すと案件チャット（/cases/[caseId]/chat）を開く。アーカイブ済みの案件は投稿できないので出さない。
 */
import Link from '@/components/Link';

import { UnreadBadge } from '@/components/chat/UnreadBadge';
import { Breadcrumbs, DASHBOARD_CRUMB } from '@/components/layout/Breadcrumbs';
import { EmptyState } from '@/components/ui/EmptyState';
import { requirePageUser } from '@/lib/auth/session';
import { listChatThreads } from '@/lib/d1/messages';
import { localDB } from '@/lib/d1/runtime';
import { formatDate, formatDateTime } from '@/lib/format';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'チャット' };

export default async function ChatListPage() {
  const user = await requirePageUser('planner', 'admin');
  const threads = await listChatThreads(await localDB(), user);

  return (
    <div className="space-y-4">
      <Breadcrumbs items={[DASHBOARD_CRUMB, { label: 'チャット' }]} />
      <h1 className="page-title">チャット</h1>

      {threads.length === 0 ? (
        <EmptyState message="進行中の案件はありません。" />
      ) : (
        <ul className="card divide-y divide-border-light p-0" aria-label="チャット一覧">
          {threads.map((t) => (
            <li key={t.caseId}>
              <Link
                href={`/cases/${t.caseId}/chat`}
                className="block px-4 py-3 transition-colors hover:bg-bg"
              >
                <div className="flex items-baseline gap-2">
                  <span className="min-w-0 truncate font-bold text-text-primary">
                    {t.coupleName || '（氏名未登録）'}
                  </span>
                  <span className="shrink-0 whitespace-nowrap">
                    <UnreadBadge count={t.unread} />
                  </span>
                  <span className="ml-auto shrink-0 text-caption text-text-muted">
                    {t.last ? formatDateTime(t.last.createdAt) : ''}
                  </span>
                </div>
                <p className="text-caption text-text-muted">
                  {t.caseCode}・挙式 {formatDate(t.weddingDate)}
                </p>
                <p className="mt-1 truncate text-body text-text-secondary">
                  {t.last
                    ? `${t.last.senderName}：${t.last.body || '（添付）'}`
                    : 'まだ発言はありません'}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
