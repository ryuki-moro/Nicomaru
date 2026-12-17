'use client';

import { useEffect, useRef, useState } from 'react';

import { preferredScrollBehavior } from '@/lib/motion';

/**
 * 送信に失敗したとき、フォームの最初のエラー欄へフォーカスと画面を移す。
 * 項目のエラーが無いとき（通信の失敗など）は、上部のエラーの要約を見せる。
 *
 * 入力を直してエラーが消えるたびに動かないよう、fieldErrors の変化ではなく、
 * 失敗した送信ごとに呼ぶ focusFirstError をきっかけにする。
 */
export function useFocusFirstError() {
  const formRef = useRef<HTMLFormElement>(null);
  const [failures, setFailures] = useState(0);

  useEffect(() => {
    if (failures === 0) return;
    const form = formRef.current;
    const message =
      form?.querySelector('.field-error') ?? form?.querySelector('.banner-error') ?? null;
    // 入力欄はエラー文のすぐ前にある。選択式（ラジオ）は枠の中の最初の選択肢へ移す
    const before = message?.matches('.field-error') ? message.previousElementSibling : null;
    const controls = 'input, select, textarea';
    const input = before?.matches(controls) ? before : before?.querySelector(controls);
    (input as HTMLElement | null | undefined)?.focus({ preventScroll: true });
    (input ?? message)?.scrollIntoView({ block: 'center', behavior: preferredScrollBehavior() });
  }, [failures]);

  return { formRef, focusFirstError: () => setFailures((n) => n + 1) };
}
