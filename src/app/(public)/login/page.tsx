import { demoLogin, localD1 } from '@/lib/d1/mode';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { loginPathFor, STAFF_LOGIN_PATH } from '@/lib/auth/login-path';
import { normalizeNext } from '@/lib/auth/next';
import { getAppUser, landingPathFor } from '@/lib/auth/session';
import { VENUE_SUSPENDED_MESSAGE, VENUE_SUSPENDED_NOTICE } from '@/lib/auth/venue-suspended';

import { LoginForm } from './LoginForm';

// セッションの有無で分岐するため常に動的に評価する
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: '利用者（新郎新婦）のログイン' };

/**
 * P01 ログイン画面（新郎新婦）。スタッフは /login/staff（./staff/page.tsx）。
 * デモ版（npm run demo）だけは以前の1画面のままにし、ここから全役割で入れる。
 *
 * 正本: 基本設計書 Version 1.2 4-3 P01（表4-11）／6-3-1「認証方式」。
 *   - couple: ワンタイム認証（6桁コード）
 *   - 認証成功時の遷移先は landingPathFor(role)（4-2）
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; reset?: string; mode?: string; notice?: string }>;
}) {
  const { next, reset, mode, notice } = await searchParams;
  // 戻り先はパスと許可キーのクエリだけ（src/lib/auth/next.ts）。不正なら役割別の初期画面へ
  const destination = normalizeNext(next);

  // ログイン済みで /login を開いた場合は種別ごとの初期画面へ戻す（4-2）
  const user = await getAppUser();
  if (user) redirect(destination ?? landingPathFor(user.role));

  // 旧URL（/login?mode=password）と、スタッフの画面への戻り先はスタッフの入口へ送る。
  // デモ版は1画面のまま、パスワード入力を最初から出す
  const wantsStaff = mode === 'password' || loginPathFor(destination) === STAFF_LOGIN_PATH;
  if (wantsStaff && !demoLogin()) {
    const query = new URLSearchParams();
    if (destination) query.set('next', destination);
    if (reset === 'done') query.set('reset', 'done');
    if (notice === VENUE_SUSPENDED_NOTICE) query.set('notice', notice);
    const search = query.toString();
    redirect(search ? `${STAFF_LOGIN_PATH}?${search}` : STAFF_LOGIN_PATH);
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{demoLogin() ? 'ログイン' : '利用者（新郎新婦）のログイン'}</h1>
        <p className="mt-1 text-body text-text-muted">
          {demoLogin()
            ? '新郎新婦は確認コード、プランナー・式場管理者・システム管理者はパスワードでログインできます。'
            : localD1()
              ? 'メールアドレスに届く6桁の確認コードでログインします。'
              : 'メールアドレスだけでログインできます。届いた6桁の確認コードを入力してください。'}
        </p>
      </div>

      {reset === 'done' && (
        <div role="status" className="banner-info">
          <span>パスワードの設定が完了しました。新しいパスワードでログインしてください。</span>
        </div>
      )}

      {notice === VENUE_SUSPENDED_NOTICE && (
        <div role="alert" className="banner-warning">
          <span>{VENUE_SUSPENDED_MESSAGE}</span>
        </div>
      )}

      {demoLogin() && (
        <div role="note" className="banner-info">
          <span>
            デモ版です。入力は空欄のままでログインできます。「確認コードを送信」で新郎新婦、
            「パスワードでログイン」でプランナーとして入ります。
          </span>
        </div>
      )}
      {localD1() && !demoLogin() && (
        <a href="/dev/mailbox" target="_blank" rel="noopener noreferrer" className="btn-ghost">
          ローカル受信箱で確認コードを見る
          <span className="sr-only">（新しいタブで開きます）</span>
        </a>
      )}
      {/* デモ版は以前の1画面（新郎新婦とプランナーを切り替えられる形）のまま。本番・ローカル版は新郎新婦専用 */}
      <LoginForm
        next={destination}
        mode={demoLogin() && wantsStaff ? 'password' : 'otp'}
        switchable={demoLogin()}
      />
    </div>
  );
}
