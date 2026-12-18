/**
 * よくある質問の資料管理（#880）。式場管理者（admin）のみ。
 *
 * 資料は FAQ一次回答の根拠になる。今までは API だけで画面が無く、
 * 本番の式場は資料を入れる手段が無かった。一覧・登録・修正・無効化をここで行う。
 */
import { Breadcrumbs, DASHBOARD_CRUMB } from '@/components/layout/Breadcrumbs';
import { getAppUser } from '@/lib/auth/session';
import { listKnowledge } from '@/lib/d1/faq';
import { localDB } from '@/lib/d1/runtime';
import { redirect } from 'next/navigation';

import { KnowledgePanel } from './KnowledgePanel';

export const metadata = { title: 'よくある質問の資料' };
export const dynamic = 'force-dynamic';

export default async function KnowledgePage() {
  const user = await getAppUser();
  if (!user || user.role !== 'admin') redirect('/error?code=403');
  return (
    <div className="space-y-4">
      <Breadcrumbs items={[DASHBOARD_CRUMB, { label: 'よくある質問の資料' }]} />
      <h1 className="page-title">よくある質問の資料</h1>
      <p className="text-body text-text-secondary">
        新郎新婦の「よくある質問」で、回答の根拠になる式場の案内です。ここに登録した資料に書かれていることだけを答えます。
      </p>
      <KnowledgePanel initialItems={await listKnowledge(await localDB(), user)} />
    </div>
  );
}
