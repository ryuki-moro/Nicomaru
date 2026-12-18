import { redirectToLogin } from '@/lib/auth/login-redirect';
import { redirect } from 'next/navigation';

import { AppHeader } from '@/components/layout/AppHeader';
import { MAIN_CONTENT_ID, SkipLink } from '@/components/layout/SkipLink';
import { getAppUser } from '@/lib/auth/session';
import { CASE_WORK_ROLES, isStaff } from '@/lib/constants';
import { countUnreadNotifications } from '@/lib/d1/notifications';
import { localDB } from '@/lib/d1/runtime';

export const dynamic = 'force-dynamic';

/** planner／admin／system_admin 向け画面の外枠。パンくずは各画面が Breadcrumbs で描画する（4-3）。 */
export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const user = await getAppUser();
  if (!user) return redirectToLogin();
  if (!isStaff(user.role)) redirect('/mypage');
  // ベルの未読数。お知らせを持つのは案件業務の立場だけ（#870）
  const unreadNotifications = CASE_WORK_ROLES.includes(user.role)
    ? await countUnreadNotifications(await localDB(), user)
    : 0;

  return (
    <div className="min-h-dvh bg-bg">
      <SkipLink />
      <AppHeader
        role={user.role}
        displayName={user.displayName}
        unreadNotifications={unreadNotifications}
      />
      <main id={MAIN_CONTENT_ID} className="mx-auto w-full max-w-6xl px-4 py-6">
        {/* ローカル検証の案内は、本文の上の青いバナーをやめてヘッダーの「検証環境」の札にした（info-load 中-1） */}
        {children}
      </main>
    </div>
  );
}
