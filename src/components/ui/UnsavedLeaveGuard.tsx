/**
 * 未保存の変更があるまま画面を離れようとしたときの確認（#465・#666）。
 *
 * 編集画面に1つ置くだけで、タブを閉じる・再読み込みにはブラウザの確認を、
 * ヘッダー・パンくず・下部ナビ・戻るリンクなど画面内のリンクにはこのモーダルを出す。
 * 「編集を続ける」（Esc も同じ）を選ぶと、何も移らず編集内容はそのまま残る。
 */
'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';

import { Modal } from '@/components/ui/Modal';
import { useUnsavedGuard } from '@/lib/use-unsaved-guard';

export function UnsavedLeaveGuard({ dirty }: { dirty: boolean }) {
  const router = useRouter();
  const [leavingTo, setLeavingTo] = useState<string | null>(null);
  const stayRef = useRef<HTMLButtonElement>(null);
  useUnsavedGuard(dirty, setLeavingTo);

  const leave = () => {
    if (leavingTo === null) return;
    const href = leavingTo;
    setLeavingTo(null);
    router.push(href);
  };

  return (
    <Modal
      open={leavingTo !== null}
      labelledBy="unsaved-leave-title"
      onClose={() => setLeavingTo(null)}
      initialFocusRef={stayRef}
    >
      <h2 id="unsaved-leave-title" className="section-head">
        保存していない変更があります
      </h2>
      <p className="text-body text-text-secondary">
        このまま移ると、変更は失われます。保存するときは「編集を続ける」で戻って保存してください。
      </p>
      <div className="flex gap-3">
        <button
          ref={stayRef}
          type="button"
          className="btn-primary"
          onClick={() => setLeavingTo(null)}
        >
          編集を続ける
        </button>
        <button type="button" className="btn-secondary" onClick={leave}>
          保存せずに移る
        </button>
      </div>
    </Modal>
  );
}
