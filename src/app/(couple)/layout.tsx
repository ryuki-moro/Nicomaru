import { redirect } from 'next/navigation';
import { redirectToLogin } from '@/lib/auth/login-redirect';

import { CoupleNav } from '@/components/couple/CoupleNav';
import { AppHeader } from '@/components/layout/AppHeader';
import { MAIN_CONTENT_ID, SkipLink } from '@/components/layout/SkipLink';
import { getAppUser } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

/**
 * 新郎新婦向け画面の外枠（4-3 全画面共通仕様）。
 * ヘッダーは最小構成とし、下部に主要導線（M01／M02／M04）を固定表示する。
 *
 * 幅は 360px（max-w-phone）が基本。入力系の画面（提出フォームなど）は、メールからPCで開くと
 * 両側が大きく空いて入力欄も狭いので、PC幅（sm 以上）でだけ 560px に広げる。
 * 広げたい画面は、ページのどこかに data-wide-form を付ける。ここで :has() によりそれを見つけ、
 * max-w-phone が参照する --screen-width を切り替えるので、ヘッダー・本文・下部ナビの幅が一緒に変わる。
 * スマートフォン幅では変数を変えないため、表示はこれまでと変わらない。
 *
 * 席次の編集（SeatingChartEditor）は、会場図とゲスト一覧を横に並べるため、入力フォームとは別の
 * data-wide-seating を使い、PC幅（lg 以上）でだけ 1120px に広げる。仕組みは data-wide-form と同じ。
 */
export default async function CoupleLayout({ children }: { children: React.ReactNode }) {
  const user = await getAppUser();
  if (!user) return redirectToLogin();
  if (user.role !== 'couple') redirect('/dashboard');

  // お知らせの未読件数。補助表示なので、取れなくても画面自体は表示する
  let unreadNotifications = 0;
  try {
    const { localDB } = await import('@/lib/d1/runtime');
    const { countUnreadNotifications } = await import('@/lib/d1/notifications');
    unreadNotifications = await countUnreadNotifications(await localDB(), user);
  } catch {
    unreadNotifications = 0;
  }

  return (
    <div className="min-h-dvh bg-bg pb-20 sm:has-[[data-wide-form]]:[--screen-width:560px] lg:has-[[data-wide-seating]]:[--screen-width:1120px]">
      <SkipLink />
      <AppHeader
        role={user.role}
        displayName={user.displayName}
        minimal
        unreadNotifications={unreadNotifications}
      />
      <main id={MAIN_CONTENT_ID} className="screen py-5">
        {children}
      </main>
      <CoupleNav />
    </div>
  );
}
