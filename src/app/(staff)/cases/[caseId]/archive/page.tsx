/**
 * K05 案件削除（アーカイブ）確認（admin）
 *
 * 正本: 基本設計書 Version 1.2 4-3 K05／5-1「削除方針」／機能2-5・2-6。
 *   - 確認メッセージと対象案件名を表示する
 *   - 「アーカイブする」（status='archived'、archived_at 記録 → K01）／「キャンセル」（K02）
 *   - 物理削除は行わない。アーカイブ済み案件は K01 の表示範囲フィルタから admin が復元できる
 *
 * ボタン1つのためにクライアントコンポーネントを増やさず Server Action で完結させる（6-5）。
 * 呼び出す RPC は POST /api/cases/{caseId}/archive と同一であり、権限（admin のみ）は
 * apply_case_update() 側でも検証される。
 */
import { revalidatePath } from 'next/cache';
import Link from '@/components/Link';
import { redirect } from 'next/navigation';

import { Breadcrumbs, DASHBOARD_CRUMB } from '@/components/layout/Breadcrumbs';
import { getAppUser, requirePageUser } from '@/lib/auth/session';
import { CASE_RETENTION_DAYS } from '@/lib/constants';
import { CASE_ARCHIVED_PARAM } from '../../caseListLinks';
import { caseRow, setCaseArchived } from '@/lib/d1/cases';
import { localDB } from '@/lib/d1/runtime';
import { formatDate } from '@/lib/format';

export const dynamic = 'force-dynamic';

async function archiveCase(formData: FormData) {
  'use server';

  const caseId = String(formData.get('caseId') ?? '');
  if (!caseId) return;

  const actor = await getAppUser();
  // Server Action は layout の判定を通らないため、ここでも admin に限る
  if (!actor || actor.role !== 'admin') redirect('/error?code=403');

  const db = await localDB();
  try {
    await setCaseArchived(db, actor, caseId, true);
  } catch {
    redirect(`/cases/${caseId}/archive?error=1`);
  }

  revalidatePath('/cases');
  redirect(`/cases?${CASE_ARCHIVED_PARAM}=1`);
}

export default async function CaseArchivePage({
  params,
  searchParams,
}: {
  params: Promise<{ caseId: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  // K05 は admin のみ（4-1 表4-10）
  const user = await requirePageUser('admin');

  const { caseId } = await params;
  const { error: errorFlag } = await searchParams;

  const row = await caseRow(await localDB(), user, caseId);
  if (row.archived_at !== null) redirect('/cases?scope=archived');

  const coupleName =
    row.couple_profiles
      // 氏名は暗号化列（13-1）。読めない値はそのまま出し、確認画面を落とさない
      .map((profile) => profile.full_name)
      .filter((name) => name.length > 0)
      .join('・') || '（氏名未登録）';

  return (
    <div className="space-y-4">
      <Breadcrumbs
        items={[
          DASHBOARD_CRUMB,
          { label: '案件一覧', href: '/cases' },
          { label: row.case_code, href: `/cases/${row.id}` },
          { label: 'アーカイブ' },
        ]}
      />

      <h1 className="page-title">案件をアーカイブします</h1>

      {errorFlag && (
        <div role="alert" className="banner-error">
          <span>アーカイブできませんでした。時間をおいてもう一度お試しください。</span>
        </div>
      )}

      <div className="card space-y-3">
        <dl className="space-y-1 text-body">
          <div>
            <dt className="text-caption text-text-muted">案件番号</dt>
            <dd>{row.case_code}</dd>
          </div>
          <div>
            <dt className="text-caption text-text-muted">カップル名</dt>
            <dd>{coupleName}</dd>
          </div>
          <div>
            <dt className="text-caption text-text-muted">挙式日</dt>
            <dd>{formatDate(row.wedding_date)}</dd>
          </div>
        </dl>

        <div className="banner-info">
          <span>
            アーカイブしても、すぐには消えません。案件一覧の表示範囲を「アーカイブ済み」に切り替えると
            内容を確認でき、{CASE_RETENTION_DAYS}日以内なら復元できます。
          </span>
        </div>

        <div className="banner-warning font-bold">
          <span>
            注意: {CASE_RETENTION_DAYS}
            日たつと、新郎新婦の名前・提出物・やり取りは自動で消え、元に戻せません。
          </span>
        </div>

        <div className="flex gap-3">
          <form action={archiveCase}>
            <input type="hidden" name="caseId" value={row.id} />
            <button type="submit" className="btn-primary w-auto px-6">
              アーカイブする
            </button>
          </form>
          <Link href={`/cases/${row.id}`} className="btn-secondary w-auto px-6 text-center">
            キャンセル
          </Link>
        </div>
      </div>
    </div>
  );
}
