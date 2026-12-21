'use client';

/**
 * K03 登録完了モーダル（4-3 K03）。
 *
 * 新郎・新婦それぞれの招待URLを表示し、「コピー」「メールで送信」を提供する。
 * 外部送信は Resend によるメールのみ。LINE連携は終了している。
 *
 * 平文トークンは保存しないため（6-3-6）、このモーダルを閉じるとURLは再表示できない。
 * 「メールで送信」も再発行を伴うため、押すたびに表示中のURLは失効し、
 * 新しく発行されたURLに置き換わる。取り違えを防ぐため、応答のURLで必ず表示を更新する。
 *
 * 見た目・フォーカス移動は共通モーダル（Modal）にそろえる（Issue #206）。
 * 閉じるとURLを見られなくなるので、Esc では閉じず「閉じて案件一覧へ」だけで閉じる。
 */
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { Modal } from '@/components/ui/Modal';
import { ApiCallError, api } from '@/lib/api/client';
import { recipientSpamFolderHint } from '@/lib/spam-folder-hint';
import {
  CONTACT_CHANNEL_LABEL,
  PARTNER_ROLE_LABEL,
  SENDABLE_CHANNELS,
  type ContactChannel,
  type PartnerRole,
} from '@/lib/constants';
import { formatDateTime } from '@/lib/format';

export interface IssuedInvitation {
  id: string;
  targetPartnerRole: PartnerRole;
  channel: ContactChannel;
  expiresAt: string;
  url: string;
}

interface SendResponse {
  id: string;
  url: string;
  expiresAt: string;
  sentAt: string | null;
  delivered: boolean;
  skippedReason: string | null;
}

interface Props {
  caseId: string;
  caseCode: string;
  invitations: IssuedInvitation[];
  assignedCount: number;
  assignError: string | null;
}

export function InvitationResultModal({
  caseId,
  caseCode,
  invitations,
  assignedCount,
  assignError,
}: Props) {
  const router = useRouter();
  const [items, setItems] = useState(
    invitations.map((invitation) => ({ ...invitation, note: null as string | null })),
  );
  const [hasEmails, setHasEmails] = useState<Record<string, boolean> | null>(null);
  const [recipientEmails, setRecipientEmails] = useState<Record<string, string>>({});
  const [confirmEmails, setConfirmEmails] = useState<Record<string, string>>({});
  useEffect(() => {
    let active = true;
    api
      .get<{ invitations: { targetPartnerRole: PartnerRole; hasEmail: boolean }[] }>(
        `/api/cases/${caseId}/invitations`,
      )
      .then((result) => {
        if (active)
          setHasEmails(
            Object.fromEntries(result.invitations.map((i) => [i.targetPartnerRole, i.hasEmail])),
          );
      })
      .catch(() => {
        if (active) setHasEmails(null);
      });
    return () => {
      active = false;
    };
  }, [caseId]);
  const [busyId, setBusyId] = useState<string | null>(null);
  /** URLをコピーした・メールで送った相手。閉じる前に、まだの相手がいれば確かめる */
  const [handled, setHandled] = useState<PartnerRole[]>([]);
  const [closeAsked, setCloseAsked] = useState(false);
  const unhandled = items.filter((item) => !handled.includes(item.targetPartnerRole));
  const confirmingClose = closeAsked && unhandled.length > 0;
  const markHandled = (role: PartnerRole) =>
    setHandled((prev) => (prev.includes(role) ? prev : [...prev, role]));

  async function copy(id: string, url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setNote(id, 'コピーしました。');
      const role = items.find((i) => i.id === id)?.targetPartnerRole;
      if (role) markHandled(role);
    } catch {
      // クリップボードが使えない環境（権限拒否・非セキュアコンテキスト）でも操作を止めない
      setNote(id, 'コピーできませんでした。URLを選択して手動でコピーしてください。');
    }
  }

  function setNote(id: string, note: string | null) {
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, note } : item)));
  }

  async function send(id: string, channel: ContactChannel) {
    if (busyId) return;
    const item = items.find((i) => i.id === id);
    if (!item) return;
    const needsEmail = channel === 'email' && hasEmails?.[item.targetPartnerRole] === false;
    const recipientEmail = recipientEmails[item.targetPartnerRole]?.trim() ?? '';
    if (
      needsEmail &&
      (!recipientEmail ||
        recipientEmail.toLowerCase() !==
          confirmEmails[item.targetPartnerRole]?.trim().toLowerCase())
    ) {
      setNote(id, 'メールアドレスと確認用メールアドレスを同じ内容で入力してください。');
      return;
    }
    setBusyId(id);
    try {
      const result = await api.post<SendResponse>(`/api/cases/${caseId}/invitations/${id}/send`, {
        channel,
        ...(needsEmail ? { recipientEmail } : {}),
      });
      if (needsEmail) setHasEmails((v) => ({ ...v, [item.targetPartnerRole]: true }));
      // 再発行で表示中のURLが替わるので、コピー済みの印は付け直す
      // ローカル・デモは受信箱へ保存しただけで delivered が偽になるが、送信済み（sentAt あり）として扱う
      const sent = result.delivered || result.sentAt !== null;
      setHandled((prev) =>
        sent
          ? [...new Set([...prev, item.targetPartnerRole])]
          : prev.filter((role) => role !== item.targetPartnerRole),
      );
      setItems((prev) =>
        prev.map((item) =>
          item.id === id
            ? {
                ...item,
                // 送信は再発行を伴うため、行のIDとURLごと差し替える（6-3-6）
                id: result.id,
                url: result.url,
                expiresAt: result.expiresAt,
                channel,
                note: result.delivered
                  ? `${CONTACT_CHANNEL_LABEL[channel]}で送信しました。${recipientSpamFolderHint()}`
                  : sent
                    ? (result.skippedReason ?? `${CONTACT_CHANNEL_LABEL[channel]}で送信しました。`)
                    : (result.skippedReason ?? '送信は行われませんでした。') +
                      ' 新しいURLを発行しましたので、表示中のURLをお使いください。',
              }
            : item,
        ),
      );
    } catch (error) {
      setNote(
        id,
        error instanceof ApiCallError
          ? error.message
          : '送信に失敗しました。時間をおいてもう一度お試しください。',
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Modal open labelledBy="invitation-result-title">
      <>
        <div>
          <h2 id="invitation-result-title" className="section-head">
            案件を登録しました
          </h2>
          <p className="mt-1 text-body text-text-secondary">
            案件番号は <span className="font-medium">{caseCode}</span> です。
          </p>
        </div>

        {assignError ? (
          <div role="alert" className="banner-error">
            <span>
              {assignError}
              　案件詳細画面からやることの割り当てをやり直せます。
            </span>
          </div>
        ) : (
          <div className="banner-info">
            <span>やることを{assignedCount}件割り当て、準備タイムラインを作成しました。</span>
          </div>
        )}

        <div className="banner-info">
          <span>
            招待URLはこの画面でのみ確認できます。閉じたあとは、案件詳細の招待状況から
            新しいURLを発行してご案内ください。
          </span>
        </div>

        <ul className="space-y-3">
          {items.map((item) => (
            <li key={item.id} className="rounded-card border border-border-light p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-body font-medium">
                  {PARTNER_ROLE_LABEL[item.targetPartnerRole]}
                </span>
                <span className="text-caption text-text-muted">
                  有効期限 {formatDateTime(item.expiresAt)}
                </span>
              </div>

              <input
                readOnly
                value={item.url}
                aria-label={`${PARTNER_ROLE_LABEL[item.targetPartnerRole]}の招待URL`}
                className="field mb-2 font-mono text-caption"
                onFocus={(e) => e.currentTarget.select()}
              />

              {hasEmails?.[item.targetPartnerRole] === false && (
                <div className="mb-2 space-y-2">
                  <p className="text-label">メールで送信する場合は宛先をご入力ください。</p>
                  <label className="block text-caption">
                    メールアドレス
                    <input
                      type="email"
                      inputMode="email"
                      autoCapitalize="none"
                      spellCheck={false}
                      autoComplete="off"
                      className="field"
                      value={recipientEmails[item.targetPartnerRole] ?? ''}
                      onChange={(e) =>
                        setRecipientEmails((v) => ({
                          ...v,
                          [item.targetPartnerRole]: e.target.value,
                        }))
                      }
                    />
                  </label>
                  <label className="block text-caption">
                    メールアドレス（確認用）
                    <input
                      type="email"
                      inputMode="email"
                      autoCapitalize="none"
                      spellCheck={false}
                      autoComplete="off"
                      className="field"
                      value={confirmEmails[item.targetPartnerRole] ?? ''}
                      onChange={(e) =>
                        setConfirmEmails((v) => ({
                          ...v,
                          [item.targetPartnerRole]: e.target.value,
                        }))
                      }
                    />
                  </label>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn-secondary w-auto px-4 py-2"
                  onClick={() => copy(item.id, item.url)}
                >
                  コピー
                </button>
                {SENDABLE_CHANNELS.map((channel) => (
                  <button
                    key={channel}
                    type="button"
                    className="btn-secondary w-auto px-4 py-2"
                    disabled={busyId !== null || (channel === 'email' && hasEmails === null)}
                    onClick={() => send(item.id, channel)}
                  >
                    {CONTACT_CHANNEL_LABEL[channel]}で送信
                  </button>
                ))}
              </div>

              {item.note && <p className="mt-2 text-label text-text-secondary">{item.note}</p>}
            </li>
          ))}
        </ul>

        {/* 画面が縦に長くても閉じるボタンが隠れないよう、下端に固定する */}
        <div className="sticky bottom-0 -mx-5 -mb-4 space-y-2 rounded-b-card border-t border-border-light bg-surface px-5 py-3">
          {confirmingClose && (
            <div role="alert" className="banner-error">
              <span>
                {unhandled.map((item) => PARTNER_ROLE_LABEL[item.targetPartnerRole]).join('・')}
                の招待URLをまだコピーも送信もしていません。閉じると二度と表示できません。
              </span>
            </div>
          )}
          <button
            type="button"
            className="btn-primary"
            onClick={() =>
              unhandled.length === 0 || confirmingClose
                ? router.push('/cases')
                : setCloseAsked(true)
            }
          >
            {confirmingClose ? 'URLを控えずに閉じて案件一覧へ' : '閉じて案件一覧へ'}
          </button>
          {confirmingClose && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setCloseAsked(false)}
              autoFocus
            >
              戻ってURLを確認する
            </button>
          )}
        </div>
      </>
    </Modal>
  );
}
