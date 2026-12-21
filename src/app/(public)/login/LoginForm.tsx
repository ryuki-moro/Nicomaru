'use client';
import { ErrorSummary, FieldError } from '@/components/ui/ErrorSummary';
import { PasswordInput } from '@/components/ui/PasswordInput';
import { api, ApiCallError } from '@/lib/api/client';
import { LOGIN_EMAIL_KEY, navigateAfterSessionChange } from '@/lib/auth/navigate';
import { OTP, ROLE_LABEL, type Role } from '@/lib/constants';
import { publicDemoLogin, publicLocalD1 } from '@/lib/d1/mode';
import { SPAM_FOLDER_HINT } from '@/lib/spam-folder-hint';
import Link from '@/components/Link';
import { useCallback, useEffect, useState } from 'react';

/**
 * デモのログインで選べる式場側の役割（画面ごと・権限の広い順）。
 * システム管理者は運営専用なので、式場側の画面にだけ分けて出す。
 */
const DEMO_ROLES: Record<Mode, readonly Role[]> = {
  otp: ['couple'],
  password: ['admin', 'planner'],
};
/** 以前の1画面（デモ版の /login）で選べる式場側の役割 */
const ALL_DEMO_ROLES: readonly Role[] = ['admin', 'planner', 'couple'];
type DemoRole = Role;
/**
 * ワンタイムコード入力。
 *
 * 6桁を1つの入力欄で受け取る。マスを6つに分けると、iOS／ブラウザの
 * `autocomplete="one-time-code"` による自動入力が1マス目にしか届かず、
 * 読み上げでも6つの欄として扱われるため、1欄にして字間で桁を見やすくする。
 * 既定は border-mid 1px、入力中は primary 2px。文字は 16px 以上（iOS の自動拡大を防ぐ）。
 *
 * P02 の確認コード入力（6-6-1 のLINE案内経路）でも同じ見た目を使うため export する。
 */
export function OtpInput({
  id,
  value,
  onChange,
  onComplete,
  disabled = false,
  invalid = false,
  describedBy,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onComplete?: (value: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
}) {
  return (
    <input
      id={id}
      value={value}
      disabled={disabled}
      type="text"
      inputMode="numeric"
      // ブラウザ・iOS のSMS／メール自動入力に載せる
      autoComplete="one-time-code"
      enterKeyHint="done"
      spellCheck={false}
      maxLength={OTP.length}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      className={[
        'h-12 w-full rounded-field bg-surface px-3 text-center font-mono text-title tracking-[0.5em] text-text-primary',
        'focus:border-2 focus:border-primary focus:outline-hidden',
        'disabled:cursor-not-allowed disabled:opacity-50',
        invalid ? 'border border-danger' : 'border border-border-mid',
      ].join(' ')}
      onChange={(event) => {
        // 貼り付け・自動入力で空白やハイフンが混じっても数字だけを残す
        const next = event.target.value.replace(/\D/g, '').slice(0, OTP.length);
        if (next === value) return;
        onChange(next);
        if (next.length === OTP.length) onComplete?.(next);
      }}
    />
  );
}
type Mode = 'otp' | 'password';
/**
 * P01 ログインフォーム（表4-11）。
 *
 * 新郎新婦とスタッフで画面を分け、方式は画面ごとに1つに固定する。互いの画面へのリンクは置かない
 * （src/lib/auth/login-path.ts）:
 *   - /login       「確認コードを送信」= couple 向けのワンタイム認証（6桁コード。6-3-1）
 *   - /login/staff 「パスワードでログイン」= planner／admin／system_admin 向け
 *
 * ただしデモ版（npm run demo）の /login は、発表で役割を行き来しやすいよう以前の1画面のままにする
 * （switchable。方式の切り替えボタンと全役割のボタンを出す）。
 *
 * 送信要求はレート制限のため /api/auth/otp-request を経由する（4-3 P01）。
 * パスワード認証も /api/auth/password-login を経由する（Origin 検証と失敗の監査記録のため）。
 */
export function LoginForm({
  next,
  mode: initialMode,
  switchable = false,
  initialEmail = '',
}: {
  next: string | null;
  mode: Mode;
  /** 以前の1画面（方式の切り替えあり）にする。デモ版の /login だけで使う */
  switchable?: boolean;
  initialEmail?: string;
}) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [codeSent, setCodeSent] = useState(false);
  // 送信後はメール欄を固定する。ただし旧形式のリンクで着地に失敗したときは
  // 送信要求をしていない（どのアドレス宛てか画面が知らない）ので、入力できるままにする
  const [emailEditable, setEmailEditable] = useState(false);
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [resendIn, setResendIn] = useState(0);
  // セッションが切り替わるので、クライアントルーターを使わずページ全体で遷移する（src/lib/auth/navigate.ts）
  const goToLanding = useCallback(
    (fallback: string) => navigateAfterSessionChange(next ?? fallback),
    [next],
  );
  const handleFailure = (cause: unknown, fallbackMessage: string) => {
    if (cause instanceof ApiCallError) {
      setError(cause.message);
      setFieldErrors(cause.fieldErrors);
      return;
    }
    setError(fallbackMessage);
  };
  // パスワード設定の直後は、設定したアカウントのメールアドレスを入れておく（#783）
  useEffect(() => {
    const saved = window.sessionStorage.getItem(LOGIN_EMAIL_KEY);
    if (!saved) return;
    window.sessionStorage.removeItem(LOGIN_EMAIL_KEY);
    void Promise.resolve().then(() => setEmail(saved));
  }, []);
  // 再送信の待ち時間（6-3-1 方針(3)／5-3 resendIntervalSeconds）
  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = window.setInterval(
      () => setResendIn((current) => Math.max(current - 1, 0)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [resendIn]);
  const requestOtp = async () => {
    setPending(true);
    setError(null);
    setFieldErrors({});
    try {
      // 戻り先をメールのリンクにも載せる（4-2）。サーバー側で同じ規則で検証し直す
      await api.post('/api/auth/otp-request', { email, next: next ?? undefined });
      setCodeSent(true);
      setEmailEditable(false);
      setCode('');
      setResendIn(OTP.resendIntervalSeconds);
      setNotice(
        publicLocalD1()
          ? `${email} 宛の6桁の確認コードをローカル受信箱に保存しました（外部送信なし）。`
          : `${email} 宛に6桁の確認コードをお送りしました（有効期限は${Math.round(OTP.ttlSeconds / 60)}分）。${SPAM_FOLDER_HINT}`,
      );
    } catch (cause) {
      handleFailure(cause, 'メールを送信できませんでした。時間をおいてお試しください');
    } finally {
      setPending(false);
    }
  };
  const verifyOtp = async (submitted: string) => {
    setPending(true);
    setError(null);
    setFieldErrors({});
    try {
      const result = await api.post<{
        redirectTo: string;
      }>('/api/auth/otp-verify', {
        email,
        code: submitted,
      });
      goToLanding(result.redirectTo);
    } catch (cause) {
      handleFailure(cause, 'ログインできませんでした。時間をおいてお試しください');
      setPending(false);
    }
  };
  const signInWithPassword = async () => {
    setPending(true);
    setError(null);
    setFieldErrors({});
    try {
      const result = await api.post<{
        redirectTo: string;
      }>('/api/auth/password-login', {
        email,
        password,
      });
      goToLanding(result.redirectTo);
    } catch (cause) {
      handleFailure(cause, 'ログインできませんでした。時間をおいてお試しください');
      setPending(false);
    }
  };
  // npm run demo: 入力を確かめず、方式に応じた役割でログインする
  const signInDemo = async (role?: DemoRole) => {
    setPending(true);
    setError(null);
    try {
      const result = await api.post<{
        redirectTo: string;
      }>('/api/auth/demo-login', {
        role: role ?? (mode === 'password' ? 'planner' : 'couple'),
      });
      goToLanding(result.redirectTo);
    } catch (cause) {
      handleFailure(cause, 'デモにログインできませんでした');
      setPending(false);
    }
  };
  // 送信前の入力へ戻す（メールアドレスの打ち間違いから戻る導線）。switchable では方式も切り替える
  const resetOtp = (nextMode: Mode = mode) => {
    setMode(nextMode);
    setCodeSent(false);
    setEmailEditable(false);
    setCode('');
    setPassword('');
    setError(null);
    setNotice(null);
    setFieldErrors({});
  };
  return (
    <div className="card flex flex-col gap-4">
      <ErrorSummary message={error} />

      {notice && !error && (
        <div role="status" className="banner-info">
          <span>{notice}</span>
        </div>
      )}

      <form
        method="post"
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (pending) return;
          if (publicDemoLogin()) return void signInDemo();
          if (mode === 'password') return void signInWithPassword();
          if (!codeSent) return void requestOtp();
          return void verifyOtp(code);
        }}
      >
        <div>
          <label className="field-label" htmlFor="login-email">
            メールアドレス
          </label>
          <input
            id="login-email"
            className="field"
            type="email"
            autoCapitalize="none"
            spellCheck={false}
            inputMode="email"
            autoComplete="email"
            required={!publicDemoLogin()}
            disabled={pending || (codeSent && !emailEditable)}
            placeholder="you@example.com"
            value={email}
            aria-invalid={fieldErrors.email ? true : undefined}
            aria-describedby={fieldErrors.email ? 'login-email-error' : undefined}
            onChange={(event) => setEmail(event.target.value)}
          />
          <FieldError id="login-email-error" message={fieldErrors.email} />
        </div>

        {mode === 'password' && (
          <div>
            <label className="field-label" htmlFor="login-password">
              パスワード
            </label>
            <PasswordInput
              id="login-password"
              autoComplete="current-password"
              required={!publicDemoLogin()}
              disabled={pending}
              value={password}
              aria-invalid={fieldErrors.password ? true : undefined}
              aria-describedby={fieldErrors.password ? 'login-password-error' : undefined}
              onChange={(event) => setPassword(event.target.value)}
            />
            <FieldError id="login-password-error" message={fieldErrors.password} />
            {/* 切り替えボタンの「プランナー・管理者」を、役割を選ぶボタンと読み違えないようにする */}
            <p className="mt-1 text-label text-text-muted">
              ログイン後に使える画面は、入力したアカウントの権限で決まります。
            </p>
          </div>
        )}

        {mode === 'otp' && codeSent && (
          <div>
            <label className="field-label" htmlFor="login-code">
              ワンタイムコード（6桁）
            </label>
            <OtpInput
              id="login-code"
              value={code}
              onChange={setCode}
              onComplete={(completed) => void verifyOtp(completed)}
              disabled={pending}
              invalid={Boolean(fieldErrors.code)}
              describedBy={fieldErrors.code ? 'login-code-error' : undefined}
            />
            <FieldError id="login-code-error" message={fieldErrors.code} />
          </div>
        )}

        <button type="submit" className="btn-primary" disabled={pending}>
          {mode === 'password'
            ? 'パスワードでログイン'
            : codeSent
              ? '認証してログイン'
              : '確認コードを送信'}
        </button>
      </form>

      {mode === 'otp' && codeSent && (
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            className="btn-ghost"
            disabled={pending || resendIn > 0}
            onClick={() => void requestOtp()}
          >
            {resendIn > 0 ? `コードを再送信（${resendIn}秒後）` : 'コードを再送信する'}
          </button>
          {/* 送信後はメール欄を固定するため、打ち間違いから戻れる導線を必ず残す */}
          <button type="button" className="btn-ghost" disabled={pending} onClick={() => resetOtp()}>
            メールアドレスを入力し直す
          </button>
        </div>
      )}

      <>
        {/* 新郎新婦とスタッフの画面は行き来させない。各自が自分の入口だけを見る */}
        {(switchable || publicDemoLogin()) && (
          <div className="flex items-center gap-2">
            <span className="h-px flex-1 bg-border-light" />
            <span className="text-caption text-text-muted">または</span>
            <span className="h-px flex-1 bg-border-light" />
          </div>
        )}

        {switchable &&
          (mode === 'otp' ? (
            <button type="button" className="btn-secondary" onClick={() => resetOtp('password')}>
              パスワードでログイン（プランナー・管理者）
            </button>
          ) : (
            <button type="button" className="btn-secondary" onClick={() => resetOtp('otp')}>
              メールでログイン（新郎新婦）
            </button>
          ))}

        {publicDemoLogin() && (
          <div className="flex flex-col gap-2" role="group" aria-label="デモの役割を選んでログイン">
            <p className="text-caption text-text-muted">
              デモ用: 役割を選ぶだけでログインできます（ログイン後も画面上部で切り替えられます）。
            </p>
            {(switchable ? ALL_DEMO_ROLES : DEMO_ROLES[mode]).map((r) => (
              <button
                key={r}
                type="button"
                className="btn-secondary"
                disabled={pending}
                onClick={() => void signInDemo(r)}
              >
                {ROLE_LABEL[r]}としてログイン
              </button>
            ))}
            {(switchable || mode === 'password') && (
              <>
                <p className="mt-2 text-caption text-text-muted">
                  運営（Bellink を導入・管理する側）の画面
                </p>
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={pending}
                  onClick={() => void signInDemo('system_admin')}
                >
                  {ROLE_LABEL.system_admin}としてログイン
                </button>
              </>
            )}
          </div>
        )}

        {mode === 'password' && (
          <Link href="/password" className="btn-ghost self-center">
            パスワードをお忘れの方
          </Link>
        )}
      </>
    </div>
  );
}
