/**
 * D04 フォロー記録1件の「修正」「削除」。記録した本人の行にだけ表示する（本人判定はサーバー側でも行う）。
 *
 * 削除は元に戻せないので、その場で確認を出す（window.confirm は E2E で扱いにくいので使わない）。
 * 旧データの手段「LINE」は修正画面の選択肢に無いため、修正は出さず削除だけにする。
 */
'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';

import { FollowForm } from '@/app/(staff)/cases/[caseId]/follow/FollowForm';
import { ErrorSummary } from '@/components/ui/ErrorSummary';
import { Modal } from '@/components/ui/Modal';
import { api, handleApiError } from '@/lib/api/client';
import type { FollowMethod } from '@/lib/constants';

export function FollowLogActions({
  caseId,
  log,
}: {
  caseId: string;
  log: { id: string; method: FollowMethod; note: string | null; followed_at: string };
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const headingId = `follow-edit-${log.id}`;

  async function remove() {
    setPending(true);
    setError(null);
    try {
      await api.del(`/api/cases/${caseId}/follow-logs/${log.id}`);
      router.refresh();
    } catch (e) {
      handleApiError(e, router, { onSummary: setError, onFieldErrors: () => undefined });
      setPending(false);
    }
  }

  if (confirming) {
    return (
      <div role="alert">
        <p className="text-label text-text-primary">この記録を削除しますか？元に戻せません。</p>
        <ErrorSummary message={error} />
        <div className="mt-1 flex gap-2">
          <button
            type="button"
            className="btn-primary w-auto px-5"
            disabled={pending}
            onClick={remove}
          >
            {pending ? '削除中…' : '削除する'}
          </button>
          <button
            type="button"
            className="btn-ghost whitespace-nowrap"
            disabled={pending}
            onClick={() => setConfirming(false)}
          >
            やめる
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex gap-2">
      {log.method !== 'line' && (
        <button
          ref={editButton}
          type="button"
          className="btn-ghost"
          onClick={() => setEditing(true)}
        >
          修正
        </button>
      )}
      <button type="button" className="btn-ghost" onClick={() => setConfirming(true)}>
        削除
      </button>
      <Modal
        open={editing}
        labelledBy={headingId}
        onClose={() => setEditing(false)}
        returnFocusRef={editButton}
      >
        <h2 id={headingId} className="text-body font-bold text-text-primary">
          フォロー記録を修正する
        </h2>
        {log.method !== 'line' && (
          <FollowForm
            caseId={caseId}
            log={{ ...log, method: log.method }}
            onDone={() => setEditing(false)}
          />
        )}
        <button type="button" className="btn-ghost" onClick={() => setEditing(false)}>
          閉じる
        </button>
      </Modal>
    </div>
  );
}
