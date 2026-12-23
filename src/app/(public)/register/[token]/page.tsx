import { getAppUser, type AppUser } from '@/lib/auth/session';
import { localD1 } from '@/lib/d1/mode';
import { invitationRecipientHint, invitationStatus } from '@/lib/d1/onboarding';
import { localDB } from '@/lib/d1/runtime';
import type { Metadata } from 'next';
import { LogoutButton } from '@/components/layout/LogoutButton';
import Link from '@/components/Link';
import { RegisterForm } from './RegisterForm';
export const metadata: Metadata = { title: '初回登録', referrer: 'no-referrer' };
export const dynamic = 'force-dynamic';
/** P02の先読みは案内だけ。消費・宛先照合の最終判定はinitial-registerの原子処理に任せる。 */
export default async function RegisterPage({
  params,
}: {
  params: Promise<{
    token: string;
  }>;
}) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return <InvalidInvitation />;
  const db = await localDB();
  const status = await invitationStatus(db, token);
  if (status === 'registered') return <AlreadyRegistered />;
  if (status === 'unavailable') return <InvalidInvitation />;
  const hint = await invitationRecipientHint(db, token);
  return <RegistrationContent token={token} user={await getAppUser()} hint={hint} />;
}
function RegistrationContent({
  token,
  user,
  hint,
}: {
  token: string;
  user: AppUser | null;
  hint: Awaited<ReturnType<typeof invitationRecipientHint>>;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">はじめての設定</h1>
        <p className="mt-1 text-body text-text-muted">
          あと少しで、おふたりの準備ページが使えるようになります。
        </p>
      </div>
      {user && (
        <div role="status" className="banner-info">
          <span>{user.displayName}としてログイン中です。このURLのご本人が登録してください。</span>
          <LogoutButton to={`/register/${token}`} />
        </div>
      )}
      <div role="status" className="banner-info">
        <span>
          プランナーからお送りした招待URLです。挙式日やお名前は登録済みです。お名前を確かめて、ご連絡先のメールアドレスをご入力ください。パスワードの設定は不要で、メールに届く6桁のコードで入れます。
        </span>
      </div>
      {hint?.recipientBound && (
        <div role="note" className="banner-info">
          <span>
            {hint.maskedEmail
              ? `招待メールを受け取ったアドレス（${hint.maskedEmail}）でご登録ください。`
              : '招待メールを受け取ったアドレスでご登録ください。'}
          </span>
        </div>
      )}
      {localD1() && (
        <a href="/dev/mailbox" target="_blank" rel="noopener noreferrer" className="btn-ghost">
          ローカル受信箱で確認コードを見る
          <span className="sr-only">（新しいタブで開きます）</span>
        </a>
      )}
      <RegisterForm token={token} defaultName={hint?.fullName ?? ''} />
    </div>
  );
}
function InvalidInvitation() {
  return (
    <div className="space-y-4">
      <h1 className="page-title">有効期限が切れているか無効です</h1>
      <p>
        プランナーへ再発行をご依頼ください。すでに登録済みの方は、ログイン画面からお入りください。
      </p>
      <Link href="/login" className="btn-secondary">
        ログイン画面へ
      </Link>
    </div>
  );
}
function AlreadyRegistered() {
  return (
    <div className="space-y-4">
      <h1 className="page-title">登録済みです</h1>
      <p>このURLでの登録は完了しています。ログインしてご利用ください。</p>
      <Link href="/login" className="btn-primary">
        ログイン画面へ
      </Link>
    </div>
  );
}
