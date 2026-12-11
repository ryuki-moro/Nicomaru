import { demoLogin } from '@/lib/d1/mode';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { normalizeNext } from '@/lib/auth/next';
import { getAppUser, landingPathFor } from '@/lib/auth/session';

import { LoginForm } from '../LoginForm';

// セッションの有無で分岐するため常に動的に評価する
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'プランナー・管理者のログイン' };

/**
 * P01 ログイン画面（スタッフ）。新郎新婦は /login（../page.tsx）。
 *
 * 正本: 基本設計書 Version 1.2 4-3 P01（表4-11）／6-3-1「認証方式」。
 *   - planner／admin／system_admin: メールアドレス＋パスワード
 *   - 認証成功時の遷移先は landingPathFor(role)（4-2）
 */
export default async function StaffLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; reset?: string }>;
}) {
  const { next, reset } = await searchParams;
  const destination = normalizeNext(next);

  const user = await getAppUser();
  if (user) redirect(destination ?? landingPathFor(user.role));

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">プランナー・管理者のログイン</h1>
        <p className="mt-1 text-body text-text-muted">
          式場側の方（プランナー・式場管理者・システム管理者）は、メールアドレスとパスワードでログインします。
        </p>
      </div>

      {reset === 'done' && (
        <div role="status" className="banner-info">
          <span>パスワードの設定が完了しました。新しいパスワードでログインしてください。</span>
        </div>
      )}

      {demoLogin() && (
        <div role="note" className="banner-info">
          <span>
            デモ版です。入力は空欄のままでログインできます。「パスワードでログイン」でプランナーとして入ります。
          </span>
        </div>
      )}
      <LoginForm next={destination} mode="password" />
    </div>
  );
}
