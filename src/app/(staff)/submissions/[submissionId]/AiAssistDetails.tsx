/**
 * D02 の「AIの補助」の折りたたみ部分（#370）。
 *
 * 見出しと状態の要約は呼び出し側（page.tsx）で details の外に置く。
 * summary の中に見出しや要約を入れると、ボタン名に混ざって長く読まれ、見出しジャンプでも辿れないため。
 *
 * 確認してほしいもの（不備の指摘・確認待ちの分類）があるときは開いた状態で始める。
 * open は初回の値だけ使い、以降の開け閉めは利用者に任せる
 * （採用・破棄のあとの router.refresh() で条件が変わっても、勝手に閉じない）。
 */
'use client';

import { useState, type ReactNode } from 'react';

export function AiAssistDetails({
  initiallyOpen,
  children,
}: {
  initiallyOpen: boolean;
  children: ReactNode;
}) {
  const [open] = useState(initiallyOpen);
  return (
    <details className="group mt-2" open={open || undefined}>
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-1 text-body text-link [&::-webkit-details-marker]:hidden">
        AIの補助の内容
        {/* 開閉の状態は details 自体が伝えるので、矢印は読み上げない */}
        <span aria-hidden="true" className="transition-transform group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div className="mt-3 divide-y divide-border-light">{children}</div>
    </details>
  );
}
