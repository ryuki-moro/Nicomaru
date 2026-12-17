'use client';
import { navigateAfterSessionChange } from '@/lib/auth/navigate';
import { useState } from 'react';
/** 機能1-5 ログアウト。全画面ヘッダーから呼べるようにする（4-3）。 */
/** `to` はログアウト後の遷移先（既定はログイン画面） */
export function LogoutButton({ to = '/login' }: { to?: string }) {
  const [pending, setPending] = useState(false);
  return (
    <button
      type="button"
      className="btn-ghost relative min-h-[36px] shrink-0 whitespace-nowrap px-3 py-1 text-caption after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']"
      disabled={pending}
      onClick={async () => {
        setPending(true);
        {
          const result = await fetch('/api/auth/sign-out', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}',
          });
          if (!result.ok) {
            setPending(false);
            return;
          }
        }
        // 古いセッションで描画した画面のキャッシュを残さないよう、ページ全体で遷移する（src/lib/auth/navigate.ts）
        navigateAfterSessionChange(to);
      }}
    >
      ログアウト
    </button>
  );
}
