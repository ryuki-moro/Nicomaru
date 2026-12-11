import { EmptyState } from '@/components/ui/EmptyState';
import type { AppUser } from '@/lib/auth/session';

// 新郎新婦に進行中の案件が無いときの案内。準備中とアーカイブ済み（閲覧終了）を出し分ける。
export async function NoCaseNotice({ user }: { user: AppUser }) {
  const { localDB } = await import('@/lib/d1/runtime');
  const { hasArchivedCase } = await import('@/lib/d1/cases');
  const archived = await hasArchivedCase(await localDB(), user);
  return (
    <EmptyState
      message={
        archived
          ? 'この挙式の情報は、閲覧できる期間が終了しました。ご不明な点は式場へお問い合わせください。'
          : '担当プランナーが準備を進めています。案件の情報が届くまでお待ちください。'
      }
    />
  );
}
