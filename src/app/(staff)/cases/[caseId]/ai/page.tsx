/**
 * 新郎新婦とAIの会話（担当者側、#873）。読むだけで、書き込みはしない。
 * 読めるのは担当プランナーと自式場の管理者（案件の scope）。答えられなかった質問の引き継ぎ（#814）や
 * 誤答の確認に使う。方針は docs/AI会話.md。
 */
import { redirect } from 'next/navigation';

import { Breadcrumbs, DASHBOARD_CRUMB } from '@/components/layout/Breadcrumbs';
import { EmptyState } from '@/components/ui/EmptyState';
import { requirePageUser } from '@/lib/auth/session';
import { getConversation, listConversations } from '@/lib/d1/ai-conversations';
import { caseRow } from '@/lib/d1/cases';
import { localDB } from '@/lib/d1/runtime';
import { formatCoupleNames, formatDate, formatDateTime } from '@/lib/format';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'AIの会話' };

export default async function CaseAiConversationsPage({
  params,
}: {
  params: Promise<{ caseId: string }>;
}) {
  const { caseId } = await params;
  const user = await requirePageUser('planner', 'admin');
  const db = await localDB();
  let weddingCase: Awaited<ReturnType<typeof caseRow>>;
  try {
    weddingCase = await caseRow(db, user, caseId);
  } catch (error) {
    if ((error as { code?: string }).code === 'NOT_FOUND') redirect('/error?code=404');
    throw error;
  }
  const coupleName = formatCoupleNames(
    weddingCase.couple_profiles.map((p) => ({
      partnerRole: p.partner_role,
      fullName: p.full_name,
    })),
  );
  const conversations = await Promise.all(
    (await listConversations(db, user, caseId)).map((c) => getConversation(db, user, c.id)),
  );

  return (
    <div>
      <Breadcrumbs
        className="mb-3"
        items={[
          DASHBOARD_CRUMB,
          { label: '案件一覧', href: '/cases' },
          { label: weddingCase.case_code, href: `/cases/${caseId}` },
          { label: 'AIの会話' },
        ]}
      />
      <h1 className="page-title">AIの会話</h1>
      <p className="mb-3 mt-1 text-label text-text-muted">
        {weddingCase.case_code}
        {coupleName && ` / ${coupleName} さま`} ・ 挙式日 {formatDate(weddingCase.wedding_date)}
      </p>
      {conversations.every((c) => c.messages.length === 0) ? (
        <EmptyState message="まだAIへの質問はありません。" />
      ) : (
        <div className="max-w-3xl space-y-6">
          {conversations
            .filter((c) => c.messages.length > 0)
            .map((c) => (
              <section key={c.id} aria-label={`${formatDateTime(c.created_at)} からの会話`}>
                <h2 className="mb-2 text-label text-text-muted">
                  {formatDateTime(c.created_at)} から
                </h2>
                <ul className="space-y-2">
                  {c.messages.map((m) => (
                    <li
                      key={m.id}
                      className={
                        m.role === 'couple' ? 'card ml-12 space-y-1' : 'card mr-12 space-y-1'
                      }
                    >
                      <p className="text-caption text-text-muted">
                        {m.role === 'couple' ? '新郎新婦' : 'AI'}・{formatDateTime(m.created_at)}
                      </p>
                      <p className="whitespace-pre-wrap text-body">{m.body}</p>
                      {m.sources && (
                        <p className="text-label text-text-muted">
                          根拠: {m.sources.map((s) => s.title).join('、')}
                        </p>
                      )}
                      {m.handoff === 'sent' && (
                        <p className="text-label text-text-muted">案件チャットに送られました</p>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
        </div>
      )}
    </div>
  );
}
