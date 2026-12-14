/**
 * 未保存の変更があるあいだ、タブを閉じる・再読み込み・別サイトへ移るときにブラウザの確認を出す（#465）。
 * 画面内のリンクで離れるときの確認は、各画面で出す。
 */
'use client';

import { useEffect } from 'react';

export function useUnsavedGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);
}
