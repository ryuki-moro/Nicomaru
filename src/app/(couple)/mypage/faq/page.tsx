import { EmptyState } from '@/components/ui/EmptyState';
import { requirePageUser } from '@/lib/auth/session';
import { listCases } from '@/lib/d1/cases';
import { localDB } from '@/lib/d1/runtime';
import { FaqForm } from './FaqForm';

export const metadata = { title: 'よくある質問' };
export const dynamic = 'force-dynamic';

export default async function FaqPage() {
  const user = await requirePageUser('couple');
  const caseId = (await listCases(await localDB(), user)).items[0]?.id;
  if (!caseId) return <EmptyState message="案件の情報が届くまでお待ちください。" />;
  return (
    <div className="space-y-5">
      <h1 className="section-head">よくある質問</h1>
      <FaqForm caseId={caseId} />
    </div>
  );
}
