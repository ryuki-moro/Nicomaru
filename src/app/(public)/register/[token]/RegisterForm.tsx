'use client';

import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import { OtpInput } from '@/app/(public)/login/LoginForm';
import { ErrorSummary, FieldError } from '@/components/ui/ErrorSummary';
import { Modal } from '@/components/ui/Modal';
import { api, ApiCallError } from '@/lib/api/client';
import { navigateAfterSessionChange } from '@/lib/auth/navigate';
import { INPUT_LIMITS, OTP } from '@/lib/constants';
import { spamFolderHint } from '@/lib/spam-folder-hint';

/** /api/auth/initial-register の応答（6-6-1）。 */
type RegisterResponse =
  | { status: 'verification_required'; email: string }
  | { status: 'registered'; sessionEstablished: boolean; redirectTo: string };

/**
 * コード入力の目的。
 *   - 'verify'  : LINE案内（recipient_email が NULL）の招待。検証できるまで案件へ紐付けない（6-6-1）
 *   - 'session' : 登録は済んだがサーバー側でセッションを確立できなかった場合の代替経路
 */
type OtpPurpose = 'verify' | 'session';

/**
 * 確認コードを送ったことを同一タブの sessionStorage に残す（#778）。
 * メールアプリから戻ったときや読み直したときに、最初の入力画面へ戻さずコード欄を出すため。
 */
const SENT_CODE_KEY = 'nicomaru:register-sent-code';
const sentCodeSchema = z.object({
  token: z.string(),
  email: z.string(),
  fullName: z.string(),
  purpose: z.enum(['verify', 'session']),
  sentAt: z.number(),
});
type SentCode = z.infer<typeof sentCodeSchema>;

/** 残しておいた送信の記録を読み、再送までの残り秒数を付ける。別の招待や壊れた値は使わない。 */
export function restoreSentCode(raw: string | null, token: string, now: number) {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = sentCodeSchema.safeParse(value);
  if (!parsed.success || parsed.data.token !== token) return null;
  const elapsed = Math.floor((now - parsed.data.sentAt) / 1000);
  return { ...parsed.data, resendIn: Math.max(OTP.resendIntervalSeconds - elapsed, 0) };
}

function sentNotice(purpose: OtpPurpose, email: string) {
  return purpose === 'verify'
    ? `${email} 宛に確認コードをお送りしました。ご本人さま確認のため、6桁のコードをご入力ください。${spamFolderHint()}`
    : `${email} 宛にログイン用の6桁のコードをお送りしました。${spamFolderHint()}`;
}

/** 送信ボタンの文言。待っている間は何をしているかを示す。 */
export function submitLabel(otpPurpose: OtpPurpose | null, pending: boolean) {
  if (otpPurpose === null) return pending ? '送信中…' : '登録してマイページへ';
  return pending ? '確認中…' : '確認してマイページへ';
}

/**
 * P02 初回登録フォーム（表4-12）。
 *   メールアドレス（必須・メール形式・重複）／氏名（必須）／利用規約同意（必須）。
 *   パスワードは設定せず、登録完了と同時にワンタイム認証でセッションを確立する（6-3-1）。
 */
export function RegisterForm({ token, defaultName }: { token: string; defaultName: string }) {
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState(defaultName);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);
  const termsButtonRef = useRef<HTMLButtonElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const focusEmailRef = useRef(false);

  const [otpPurpose, setOtpPurpose] = useState<OtpPurpose | null>(null);
  const [code, setCode] = useState('');
  const [resendIn, setResendIn] = useState(0);

  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // 確認コードを送ったあとに読み直したら、コード欄と再送までの秒数を戻す（#778）
  useEffect(() => {
    const sent = restoreSentCode(window.sessionStorage.getItem(SENT_CODE_KEY), token, Date.now());
    if (!sent) return;
    void Promise.resolve().then(() => {
      setEmail(sent.email);
      setFullName(sent.fullName);
      setTermsAccepted(true);
      setOtpPurpose(sent.purpose);
      setResendIn(sent.resendIn);
      setNotice(sentNotice(sent.purpose, sent.email));
    });
  }, [token]);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = window.setInterval(
      () => setResendIn((current) => Math.max(current - 1, 0)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [resendIn]);

  // 「メールアドレスを修正」の後、入力欄が編集可能になってからフォーカスを移す
  useEffect(() => {
    if (otpPurpose !== null || !focusEmailRef.current) return;
    focusEmailRef.current = false;
    emailRef.current?.focus();
  }, [otpPurpose]);

  /** コード画面から入力画面へ戻る（#406）。氏名と同意は保持し、メール欄を直せるようにする。 */
  const editEmail = () => {
    window.sessionStorage.removeItem(SENT_CODE_KEY);
    setOtpPurpose(null);
    setCode('');
    setError(null);
    setNotice(null);
    setFieldErrors({});
    focusEmailRef.current = true;
  };

  const handleFailure = (cause: unknown, fallbackMessage: string) => {
    if (cause instanceof ApiCallError) {
      setError(cause.message);
      setFieldErrors(cause.fieldErrors);
      return;
    }
    setError(fallbackMessage);
  };

  /**
   * 確認コードを送る。先にコード欄へ進めておくので、送信が遅れても失敗しても行き止まりにならない。
   * 失敗したときは理由を出し、その場から再送できる。
   */
  const sendCode = async (purpose: OtpPurpose) => {
    setOtpPurpose(purpose);
    setCode('');
    setNotice(`${email} 宛に確認コードを送っています。しばらくお待ちください。`);
    try {
      await api.post('/api/auth/otp-request', { email });
    } catch (cause) {
      setNotice(null);
      handleFailure(cause, 'メールを送信できませんでした。時間をおいてお試しください');
      return;
    }
    setResendIn(OTP.resendIntervalSeconds);
    setNotice(sentNotice(purpose, email));
    const sent: SentCode = { token, email, fullName, purpose, sentAt: Date.now() };
    window.sessionStorage.setItem(SENT_CODE_KEY, JSON.stringify(sent));
  };

  /** 登録要求。確認コード検証後の再送信でも同じ経路を通る（サーバー側で冪等に扱う）。 */
  const submitRegistration = async (): Promise<boolean> => {
    const result = await api.post<RegisterResponse>('/api/auth/initial-register', {
      token,
      email,
      fullName,
      termsAccepted,
    });

    if (result.status === 'verification_required') {
      await sendCode('verify');
      return false;
    }
    if (!result.sessionEstablished) {
      await sendCode('session');
      return false;
    }
    window.sessionStorage.removeItem(SENT_CODE_KEY);
    navigateAfterSessionChange(result.redirectTo);
    return true;
  };

  const register = async () => {
    setPending(true);
    setError(null);
    setNotice(null);
    setFieldErrors({});
    try {
      await submitRegistration();
    } catch (cause) {
      handleFailure(cause, '登録できませんでした。時間をおいて再度お試しください');
    } finally {
      setPending(false);
    }
  };

  const verifyCode = async (submitted: string) => {
    setPending(true);
    setError(null);
    setFieldErrors({});
    try {
      const result = await api.post<{ redirectTo: string }>('/api/auth/otp-verify', {
        email,
        code: submitted,
      });
      if (otpPurpose === 'verify') {
        // 本人確認が済んだので、同じ招待トークンでもう一度登録要求を出して案件へ紐付ける（6-6-1）
        setNotice(null);
        await submitRegistration();
        return;
      }
      window.sessionStorage.removeItem(SENT_CODE_KEY);
      navigateAfterSessionChange(result.redirectTo);
    } catch (cause) {
      handleFailure(cause, '確認できませんでした。時間をおいて再度お試しください');
    } finally {
      setPending(false);
    }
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
          if (otpPurpose) return void verifyCode(code);
          return void register();
        }}
      >
        <div>
          <label className="field-label" htmlFor="register-email">
            メールアドレス
          </label>
          <input
            ref={emailRef}
            id="register-email"
            className="field"
            type="email"
            autoCapitalize="none"
            spellCheck={false}
            inputMode="email"
            autoComplete="email"
            required
            disabled={pending || otpPurpose !== null}
            placeholder="you@example.com"
            value={email}
            aria-invalid={fieldErrors.email ? true : undefined}
            onChange={(event) => setEmail(event.target.value)}
          />
          <FieldError message={fieldErrors.email} />
        </div>

        <div>
          <label className="field-label" htmlFor="register-name">
            お名前
          </label>
          <input
            id="register-name"
            className="field"
            type="text"
            autoComplete="name"
            required
            maxLength={INPUT_LIMITS.shortText}
            disabled={pending || otpPurpose !== null}
            placeholder="山田 太郎"
            value={fullName}
            aria-invalid={fieldErrors.fullName ? true : undefined}
            onChange={(event) => setFullName(event.target.value)}
          />
          <FieldError message={fieldErrors.fullName} />
        </div>

        {otpPurpose === null && (
          <div>
            {/* 同意チェック行 */}
            <label className="flex min-h-11 items-center gap-2 text-caption text-text-secondary">
              <input
                type="checkbox"
                className="h-4 w-4 shrink-0 accent-primary"
                checked={termsAccepted}
                disabled={pending}
                aria-invalid={fieldErrors.termsAccepted ? true : undefined}
                onChange={(event) => setTermsAccepted(event.target.checked)}
              />
              <span>利用規約と個人情報の取り扱いに同意します</span>
            </label>
            <FieldError message={fieldErrors.termsAccepted} />
            <button
              ref={termsButtonRef}
              type="button"
              className="btn-ghost mt-1 text-caption"
              onClick={() => setTermsOpen(true)}
            >
              利用規約を見る
            </button>
          </div>
        )}

        {otpPurpose !== null && (
          <div>
            <label className="field-label" htmlFor="register-code">
              {otpPurpose === 'verify' ? '確認コード（6桁）' : 'ワンタイムコード（6桁）'}
            </label>
            <OtpInput
              id="register-code"
              value={code}
              onChange={setCode}
              onComplete={(completed) => void verifyCode(completed)}
              disabled={pending}
              invalid={Boolean(fieldErrors.code)}
              describedBy={fieldErrors.code ? 'register-code-error' : undefined}
            />
            <FieldError id="register-code-error" message={fieldErrors.code} />
          </div>
        )}

        <button type="submit" className="btn-primary" disabled={pending}>
          {submitLabel(otpPurpose, pending)}
        </button>
      </form>

      {otpPurpose !== null && (
        <button
          type="button"
          className="btn-ghost self-center"
          disabled={pending || resendIn > 0}
          onClick={() => {
            setError(null);
            setPending(true);
            void sendCode(otpPurpose).finally(() => setPending(false));
          }}
        >
          {resendIn > 0 ? `コードを再送信（${resendIn}秒後）` : 'コードを再送信する'}
        </button>
      )}

      {otpPurpose === 'verify' && (
        <button
          type="button"
          className="btn-ghost self-center"
          disabled={pending}
          onClick={editEmail}
        >
          メールアドレスを修正
        </button>
      )}

      <Modal
        open={termsOpen}
        labelledBy="terms-title"
        onClose={() => setTermsOpen(false)}
        returnFocusRef={termsButtonRef}
      >
        <h2 id="terms-title" className="section-head">
          利用規約（要約）
        </h2>
        <ul className="flex flex-col gap-2 text-body text-text-secondary">
          <li>本サービスは、結婚式の準備状況をプランナーとおふたりで共有するためのものです。</li>
          <li>
            ログインはメールアドレス宛のワンタイム認証で行います。
            メールアドレスの管理がそのままアカウントの保護になりますので、
            受信できる端末・アカウントの管理にご注意ください。
          </li>
          <li>
            ご入力いただいた個人情報は、担当プランナーと式場の管理者のみが確認します。
            案件の終了後は一定期間を経て削除します。
          </li>
          <li>ご招待いただくゲストの情報を代理でご入力いただく場合があります。</li>
        </ul>
        <button type="button" className="btn-secondary" onClick={() => setTermsOpen(false)}>
          閉じる
        </button>
      </Modal>
    </div>
  );
}
