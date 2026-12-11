import { demoLogin, localD1 } from '@/lib/d1/mode';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { loginPathFor, STAFF_LOGIN_PATH } from '@/lib/auth/login-path';
import { normalizeNext } from '@/lib/auth/next';
import { getAppUser, landingPathFor } from '@/lib/auth/session';

import { LoginForm } from './LoginForm';

// セッションの有無で分岐するため常に動的に評価する
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: '利用者（新郎新婦）のログイン' };

/**
 * P01 ログイン画面（新郎新婦）。スタッフは /login/staff（./staff/page.tsx）。
 *
 * 正本: 基本設計書 Version 1.2 4-3 P01（表4-11）／6-3-1「認証方式」。
 *   - couple: ワンタイム認証（6桁コード）
 *   - 認証成功時の遷移先は landingPathFor(role)（4-2）
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; reset?: string; mode?: string }>;
}) {
  const { next, reset, mode } = await searchParams;
  // 戻り先はパスと許可キーのクエリだけ（src/lib/auth/next.ts）。不正なら役割別の初期画面へ
  const destination = normalizeNext(next);

  // ログイン済みで /login を開いた場合は種別ごとの初期画面へ戻す（4-2）
  const user = await getAppUser();
  if (user) redirect(destination ?? landingPathFor(user.role));

  // 旧URL（/login?mode=password）と、スタッフの画面への戻り先はスタッフの入口へ送る
  if (mode === 'password' || loginPathFor(destination) === STAFF_LOGIN_PATH) {
    const query = new URLSearchParams();
    if (destination) query.set('next', destination);
    if (reset === 'done') query.set('reset', 'done');
    const search = query.toString();
    redirect(search ? `${STAFF_LOGIN_PATH}?${search}` : STAFF_LOGIN_PATH);
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">利用者（新郎新婦）のログイン</h1>
        <p className="mt-1 text-body text-text-muted">
          {localD1()
            ? 'メールアドレスに届く6桁の確認コードでログインします。'
            : 'メールアドレスだけでログインできます。届いた6桁の確認コードを入力してください。'}
        </p>
      </div>

      {demoLogin() && (
        <div role="note" className="banner-info">
          <span>デモ版です。入力は空欄のままで、新郎新婦としてログインできます。</span>
        </div>
      )}
      {localD1() && !demoLogin() && (
        <a href="/dev/mailbox" target="_blank" rel="noopener noreferrer" className="btn-ghost">
          ローカル受信箱で確認コードを見る
        </a>
      )}
      <LoginForm next={destination} mode="otp" />
    </div>
  );
}
