/**
 * 未保存の変更があるあいだ、編集内容を失う移動の前に確認を出す（#465・#666）。
 *
 *   - タブを閉じる・再読み込み・別サイトへ移る … ブラウザ標準の確認（beforeunload）
 *   - 画面内のリンク（ヘッダー・パンくず・下部ナビ・戻るリンクなど）… 移動を止め、
 *     呼び出し側に移り先を渡す。確認の画面は UnsavedLeaveGuard が出す
 *
 * next/link の移動はページを読み直さないので、beforeunload では止められない。
 * そこで document で click を先に受け（capture）、画面内のリンクなら止める。
 */
'use client';

import { useEffect, useRef } from 'react';

interface ClickLike {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
}

interface AnchorLike {
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
}

/**
 * このクリックで同じアプリの別の画面へ移るなら、移り先（パス＋クエリ＋ハッシュ）を返す。
 * 止めなくてよいクリックなら null。
 *   - 新しいタブ・ウィンドウで開く操作（中ボタン・Ctrl/⌘/Shift/Alt＋クリック・target="_blank"）は、
 *     いまの画面の編集内容を失わないので止めない
 *   - ダウンロード、別サイト、同じ画面の中の移動（#見出し だけが違う）も止めない
 */
export function guardedHref(
  event: ClickLike,
  anchor: AnchorLike,
  current: { origin: string; pathname: string; search: string },
): string | null {
  if (event.defaultPrevented || event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const href = anchor.getAttribute('href');
  if (href === null || href === '' || href.startsWith('#')) return null;
  if (anchor.hasAttribute('download')) return null;
  const target = anchor.getAttribute('target');
  if (target && target !== '_self') return null;

  let url: URL;
  try {
    url = new URL(href, `${current.origin}${current.pathname}${current.search}`);
  } catch {
    return null;
  }
  if (url.origin !== current.origin) return null;
  if (url.pathname === current.pathname && url.search === current.search) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * dirty のあいだ、ページを離れる操作に確認を出す。
 * onLeaveRequest を渡すと、画面内のリンクが押されたときに移動を止め、移り先を渡す。
 * 渡さなければ、ブラウザ標準の確認（タブを閉じる・再読み込み）だけを出す。
 */
export function useUnsavedGuard(dirty: boolean, onLeaveRequest?: (href: string) => void) {
  const onLeaveRef = useRef(onLeaveRequest);
  useEffect(() => {
    onLeaveRef.current = onLeaveRequest;
  });

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    const onClick = (event: MouseEvent) => {
      const notify = onLeaveRef.current;
      if (!notify) return;
      const anchor = (event.target as Element | null)?.closest?.('a[href]');
      if (!anchor) return;
      const href = guardedHref(event, anchor, window.location);
      if (href === null) return;
      // next/link の移動より先に止める（React はルート要素で受けるので、document の capture が先に動く）
      event.preventDefault();
      event.stopPropagation();
      notify(href);
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty]);
}
