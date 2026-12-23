/**
 * U03 利用者変更フォームと U04 削除確認（admin／system_admin）。
 *
 * 正本: 基本設計書 Version 1.2 4-3 表4-20／U04 の記述／6-3-1。
 *   パスワードは本画面では扱わない（本人が P03 から設定・再設定する）。
 *   利用者種別・所属式場は変更不可。
 *   削除するとデータベースからも消す（ほかの記録が指していれば個人情報だけを消す）。担当案件のある planner は引き継ぎ先の指定が必須。
 *
 * Auth ユーザーの操作を伴うため、更新・削除は /api/admin/users/{userId} を経由する（6-3-5）。
 */
'use client';

import Link from '@/components/Link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { ErrorSummary, FieldError } from '@/components/ui/ErrorSummary';
import { api, handleApiError } from '@/lib/api/client';
import { INPUT_LIMITS, USER_STATUS_LABEL } from '@/lib/constants';
import { recipientSpamFolderHint } from '@/lib/spam-folder-hint';

import { USER_DELETED_PARAM } from '../UserDeletedNotice';

/** 表4-20 の「状態」。deleted は U04 の削除でのみ付き、選択肢には出さない。 */
const EDITABLE_STATUSES = ['active', 'invited', 'suspended'] as const;
type EditableStatus = (typeof EDITABLE_STATUSES)[number];

export interface SuccessorOption {
  id: string;
  displayName: string;
}

interface Props {
  userId: string;
  roleLabel: string;
  venueName: string;
  initial: {
    displayName: string;
    email: string;
    phone: string;
    status: EditableStatus;
  };
  /** ログイン中の本人かどうか。U04「ログイン中の自身は削除不可」 */
  isSelf: boolean;
  /** 担当中（アーカイブ前）の案件数。0 より大きいときは引き継ぎ先の指定が必須 */
  assignedCaseCount: number;
  successorOptions: SuccessorOption[];
  /** 引き継ぎ先がいないときに登録へ案内する先。式場管理者はプランナー、システム管理者は式場管理者を登録できる */
  successorSignup: { href: string; roleLabel: string };
  /** パスワードを一度でも設定した人か。未設定の人は利用中にできない（初回設定待ちに戻す） */
  passwordSet: boolean;
}

export function UserEditForm({
  userId,
  roleLabel,
  venueName,
  initial,
  isSelf,
  assignedCaseCount,
  successorOptions,
  successorSignup,
  passwordSet,
}: Props) {
  const router = useRouter();

  const [displayName, setDisplayName] = useState(initial.displayName);
  const [email, setEmail] = useState(initial.email);
  const [phone, setPhone] = useState(initial.phone);
  const [status, setStatus] = useState<EditableStatus>(initial.status);
  const neverSetPassword =
    initial.status === 'invited' || (initial.status === 'suspended' && !passwordSet);

  const [saving, setSaving] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [successorId, setSuccessorId] = useState('');

  const reset = () => {
    setSummary(null);
    setNotice(null);
    setFieldErrors({});
  };

  /** 4-3 エラー表示規約の適用。共通処理（api/client.ts）と名前が衝突しないよう別名にする。 */
  const showApiError = (error: unknown) => {
    handleApiError(error, router, {
      onSummary: setSummary,
      onFieldErrors: setFieldErrors,
    });
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    reset();
    setSaving(true);
    try {
      await api.patch(`/api/admin/users/${userId}`, {
        displayName,
        email,
        phone: phone.trim() === '' ? null : phone,
        status,
      });
      setNotice('変更を保存しました。');
      router.refresh();
    } catch (error) {
      showApiError(error);
    } finally {
      setSaving(false);
    }
  };

  const handleResend = async () => {
    reset();
    setSaving(true);
    try {
      const result = await api.patch<{ mailDelivered: boolean | null }>(
        `/api/admin/users/${userId}`,
        { resendInviteLink: true },
      );
      setNotice(
        result.mailDelivered
          ? `初回パスワード設定リンクを再送しました。${recipientSpamFolderHint()}`
          : 'リンクは発行しましたが、メールを送信できませんでした。メール設定を確認してください。',
      );
    } catch (error) {
      showApiError(error);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    reset();
    setSaving(true);
    try {
      await api.del(`/api/admin/users/${userId}`, {
        ...(successorId ? { successorPlannerId: successorId } : {}),
      });
      router.push(`/users?${USER_DELETED_PARAM}=1`);
      router.refresh();
    } catch (error) {
      showApiError(error);
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <form method="post" onSubmit={handleSubmit} noValidate className="card space-y-4">
        <ErrorSummary message={summary} />
        {notice && (
          <p role="status" className="banner-info">
            {notice}
          </p>
        )}

        <div>
          <label className="field-label" htmlFor="user-name">
            氏名（必須）
          </label>
          <input
            id="user-name"
            className="field"
            value={displayName}
            maxLength={INPUT_LIMITS.shortText}
            onChange={(e) => setDisplayName(e.target.value)}
            required
            aria-invalid={fieldErrors.displayName ? true : undefined}
          />
          <FieldError message={fieldErrors.displayName} />
        </div>

        <div>
          <label className="field-label" htmlFor="user-email">
            メールアドレス（必須）
          </label>
          <input
            id="user-email"
            className="field"
            type="email"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            autoComplete="off"
            value={email}
            maxLength={255}
            onChange={(e) => setEmail(e.target.value)}
            required
            aria-invalid={fieldErrors.email ? true : undefined}
          />
          <p className="mt-1 text-label text-text-muted">
            変更すると、ログインに使うメールアドレスも同時に切り替わります。
          </p>
          <FieldError message={fieldErrors.email} />
        </div>

        <div>
          <label className="field-label" htmlFor="user-phone">
            電話番号（任意・数字とハイフン）
          </label>
          <input
            id="user-phone"
            className="field"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            value={phone}
            maxLength={30}
            onChange={(e) => setPhone(e.target.value)}
            aria-invalid={fieldErrors.phone ? true : undefined}
          />
          <FieldError message={fieldErrors.phone} />
        </div>

        <div>
          <label className="field-label" htmlFor="user-status">
            状態（必須）
          </label>
          <select
            id="user-status"
            className="field"
            value={status}
            onChange={(e) => setStatus(e.target.value as EditableStatus)}
            required
          >
            {EDITABLE_STATUSES.filter((value) =>
              // パスワードを設定していない人は利用中にできず、初回設定待ちか停止だけ選べる
              neverSetPassword ? value !== 'active' : value !== 'invited',
            ).map((value) => (
              <option key={value} value={value}>
                {USER_STATUS_LABEL[value]}
              </option>
            ))}
          </select>
          {status === 'suspended' && (
            <p className="mt-1 text-label text-text-muted">
              停止中にすると、この利用者はすぐにログインできなくなります。
              {neverSetPassword
                ? `あとから「${USER_STATUS_LABEL.invited}」に戻せます。`
                : 'あとから利用中に戻せます。'}
            </p>
          )}
          {status === 'suspended' && initial.status !== 'suspended' && assignedCaseCount > 0 && (
            <p role="alert" className="banner-error mt-2">
              <span>
                担当中の案件が{assignedCaseCount}
                件あります。停止しても担当は変わらないため、先に別の担当者へ引き継いでください。
                {successorOptions.length > 0 ? (
                  '（削除の欄から引き継げます）'
                ) : (
                  <>
                    引き継ぎ先にできる担当者がいません。
                    <Link href={successorSignup.href} className="underline">
                      先に{successorSignup.roleLabel}を登録
                    </Link>
                    し、その方がパスワードを設定してから引き継いでください。
                  </>
                )}
              </span>
            </p>
          )}
          <FieldError message={fieldErrors.status} />
        </div>

        <div className="flex flex-wrap gap-6">
          <div>
            <span className="field-label">利用者種別</span>
            <p className="text-body">{roleLabel}</p>
          </div>
          <div>
            <span className="field-label">所属式場</span>
            <p className="text-body">{venueName}</p>
          </div>
        </div>
        <p className="text-label text-text-muted">
          利用者種別と所属式場は変更できません。変更が必要な場合は、削除して別のメールアドレスで登録し直してください。削除したメールアドレスは再利用できません。
        </p>

        <div className="flex gap-3 pt-2">
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? '処理しています…' : '変更を保存'}
          </button>
          <Link href="/users" className="btn-secondary block text-center">
            利用者一覧へ戻る
          </Link>
        </div>
      </form>

      {initial.status === 'invited' && (
        <section className="card space-y-2">
          <h2 className="section-head">初回パスワード設定リンク</h2>
          <p className="text-body text-text-secondary">
            まだパスワードが設定されていません。リンクの期限が切れている場合は、ここから再送できます。
          </p>
          <button
            type="button"
            className="btn-secondary w-auto"
            disabled={saving}
            onClick={handleResend}
          >
            設定リンクを再送する
          </button>
        </section>
      )}

      <section className="card space-y-2">
        <h2 className="section-head">この利用者を削除</h2>
        {isSelf ? (
          <p className="text-body text-text-secondary">
            ログイン中のご自身のアカウントは削除できません。
          </p>
        ) : !confirmingDelete ? (
          <>
            <p className="text-body text-text-secondary">
              削除するとログインできなくなり、一覧とデータベースからも消えます。案件のやり取りなどに残る記録は「削除された利用者」として表示されます。
              {assignedCaseCount > 0 &&
                `担当中の案件が${assignedCaseCount}件あるため、引き継ぎ先の担当者の指定が必要です。`}
            </p>
            <button
              type="button"
              className="btn-secondary w-auto"
              disabled={saving}
              onClick={() => {
                reset();
                setConfirmingDelete(true);
              }}
            >
              削除に進む
            </button>
          </>
        ) : (
          <>
            <p role="alert" className="banner-error">
              {initial.displayName} さんを削除します。よろしいですか。
            </p>

            {assignedCaseCount > 0 && successorOptions.length === 0 && (
              <p role="alert" className="banner-error">
                <span>
                  担当中の案件が{assignedCaseCount}
                  件ありますが、引き継ぎ先にできる担当者がいません。
                  <Link href={successorSignup.href} className="underline">
                    先に{successorSignup.roleLabel}を登録
                  </Link>
                  し、その方がパスワードを設定してから、もう一度削除してください。
                </span>
              </p>
            )}

            {assignedCaseCount > 0 && successorOptions.length > 0 && (
              <div>
                <label className="field-label" htmlFor="successor">
                  引き継ぎ先の担当者（必須）
                </label>
                <select
                  id="successor"
                  className="field"
                  value={successorId}
                  onChange={(e) => setSuccessorId(e.target.value)}
                  required
                  aria-invalid={fieldErrors.successorPlannerId ? true : undefined}
                >
                  <option value="">選択してください</option>
                  {successorOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.displayName}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-label text-text-muted">
                  担当中の{assignedCaseCount}件の案件が、選んだ担当者に切り替わります。
                </p>
                <FieldError message={fieldErrors.successorPlannerId} />
              </div>
            )}

            <div className="flex gap-3 pt-1">
              <button
                type="button"
                className="btn-primary"
                disabled={saving || (assignedCaseCount > 0 && successorOptions.length === 0)}
                onClick={handleDelete}
              >
                {saving ? '処理しています…' : '削除する'}
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={saving}
                onClick={() => setConfirmingDelete(false)}
              >
                やめる
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
