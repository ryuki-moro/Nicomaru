import { localD1 } from '@/lib/d1/mode';
import { redirectToLogin } from '@/lib/auth/login-redirect';
import { redirect } from 'next/navigation';

import { AppHeader } from '@/components/layout/AppHeader';
import { MAIN_CONTENT_ID, SkipLink } from '@/components/layout/SkipLink';
import { getAppUser } from '@/lib/auth/session';
import { isStaff } from '@/lib/constants';

export const dynamic = 'force-dynamic';

/** planner／admin／system_admin 向け画面の外枠。パンくずは各画面が Breadcrumbs で描画する（4-3）。 */
export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const user = await getAppUser();
  if (!user) return redirectToLogin();
  if (!isStaff(user.role)) redirect('/mypage');

  return (
    <div className="min-h-dvh bg-bg">
      <SkipLink />
      <AppHeader role={user.role} displayName={user.displayName} />
      <main id={MAIN_CONTENT_ID} className="mx-auto w-full max-w-6xl px-4 py-6">
        {localD1() && (
          // 画面上の案内なので印刷（準備シートなど）には出さない。
          <p className="banner-info no-print mb-4">
            ローカル検証：データはこのPCの中だけに保存し、外部への送信は行いません。
          </p>
        )}
        {children}
      </main>
    </div>
  );
}
