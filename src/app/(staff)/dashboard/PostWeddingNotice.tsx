/**
 * D01 式場管理者向け。挙式日を過ぎて、まだアーカイブしていない案件があるときだけ出す。
 * 0件なら何も表示しない。押すと、その案件だけの一覧（式後）へ移る。
 */
import type { AppUser } from '@/lib/auth/session';
import { postWeddingCaseCount } from '@/lib/d1/cases';
import { localDB } from '@/lib/d1/runtime';
import Link from '@/components/Link';
import { ChevronRight } from './cards';

export async function PostWeddingNotice({ user }: { user: AppUser }) {
  const count = await postWeddingCaseCount(await localDB(), user);
  if (count === 0) return null;
  return (
    <Link
      href="/cases?scope=after"
      prefetch={false}
      className="banner-info mt-4 items-center transition-colors hover:opacity-90"
    >
      <span className="min-w-0 flex-1">
        挙式日を過ぎて、アーカイブしていない案件が{count}
        件あります。確認してアーカイブしてください。
      </span>
      <ChevronRight />
    </Link>
  );
}
