import { EmptyState } from '@/components/ui/EmptyState';
import { requirePageUser } from '@/lib/auth/session';
import { getConversation, listConversations } from '@/lib/d1/ai-conversations';
import { listCases } from '@/lib/d1/cases';
import { localDB } from '@/lib/d1/runtime';
import { AiChat } from './AiChat';

export const metadata = { title: 'AIに質問' };
export const dynamic = 'force-dynamic';

export default async function AiPage() {
  const user = await requirePageUser('couple');
  const db = await localDB();
  const caseId = (await listCases(db, user)).items[0]?.id;
  if (!caseId) return <EmptyState message="案件の情報が届くまでお待ちください。" />;
  const latest = (await listConversations(db, user, caseId))[0];
  const conversation = latest && (await getConversation(db, user, latest.id));
  return (
    // data-wide-form: 入力する画面なので、PC幅では本文を 560px に広げる（(couple)/layout.tsx）
    <div data-wide-form className="space-y-3">
      <h1 className="page-title">AIに質問</h1>
      <p className="text-label text-text-muted">
        式場の資料から答えます。担当プランナーと式場の管理者はこの会話を見られます。
      </p>
      <AiChat
        caseId={caseId}
        initialConversationId={conversation?.id ?? null}
        initialMessages={conversation?.messages ?? []}
      />
    </div>
  );
}
