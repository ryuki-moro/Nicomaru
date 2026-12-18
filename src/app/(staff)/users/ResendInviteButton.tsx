'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { api } from '@/lib/api/client';
import { recipientSpamFolderHint } from '@/lib/spam-folder-hint';

/** 初回設定待ちの人へ、設定リンクを送り直す。 */
export function ResendInviteButton({ userId }: { userId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const resend = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const result = await api.patch<{ mailDelivered: boolean | null }>(
        `/api/admin/users/${userId}`,
        { resendInviteLink: true },
      );
      setMessage(
        result.mailDelivered
          ? `設定リンクを再送しました。${recipientSpamFolderHint()}`
          : 'リンクは発行しましたが、メールを送れませんでした。メール設定を確認してください。',
      );
      router.refresh();
    } catch {
      setMessage('再送できませんでした。時間をおいてもう一度お試しください。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-1">
      <button type="button" className="btn-secondary w-auto px-3" disabled={busy} onClick={resend}>
        {busy ? '送っています…' : '設定リンクを再送'}
      </button>
      {message && (
        <p role="status" className="text-label text-text-muted">
          {message}
        </p>
      )}
    </div>
  );
}
