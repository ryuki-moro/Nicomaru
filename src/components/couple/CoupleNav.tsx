'use client';
import { activeCoupleNavItem, isCoupleNavActive } from '@/components/couple/coupleNavActive';
import {
  COUPLE_NAV_MORE,
  COUPLE_NAV_MORE_ICON,
  COUPLE_NAV_PRIMARY,
} from '@/components/couple/coupleNavItems';
import Link from '@/components/Link';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';

const TAB_CLASS = 'flex w-full flex-col items-center gap-[2px] border-t-2 pt-2 pb-[6px] text-nav';
const tabState = (active: boolean) =>
  active ? 'border-primary font-bold text-primary' : 'border-transparent text-text-muted';

function NavIcon({
  paths,
  active,
  size = 22,
}: {
  paths: readonly string[];
  active: boolean;
  size?: number;
}) {
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={active ? 2.2 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/**
 * couple 側の主要導線を下部に固定表示する（4-3 全画面共通仕様）。
 * 常設は「ホーム・やること・準備の流れ・チャット・その他」の5つ。
 * 挙式情報・ゲストの出欠・席次・アカウントは「その他」から開く
 * （項目の並びと理由は coupleNavItems.ts。Issue #368・#448）。
 *
 * 現在地は色だけに頼らず、上部のバー・太字・線の太いアイコンでも示す。その他にまとめた画面を開いているときは
 * 「その他」ボタンを現在地として示し、メニューの中でも左のバー・太字・チェックで示す。
 *
 * 「その他」は開閉ボタン（aria-expanded）と、その上に出るリンクの一覧（APG の Disclosure パターン）。
 * クリック・Enter・Space で開閉し、フォーカスはボタンに残す（もう一度押せば閉じる）。
 * ボタンで ↓ を押すと先頭、↑ を押すと末尾のリンクへ移る（閉じていれば開く）。Tab でもリンクへ進める。
 * メニューの中では ↑↓／Home／End で移動し、Esc で閉じてボタンへ戻る。
 * メニューの外を押す・フォーカスが外へ出る・画面を移ると閉じる。表示中の画面のリンクを押したときは
 * 画面が移らないので、閉じてボタンへフォーカスを戻す。
 *
 * `fixed inset-x-0 bottom-0` は scripts/screenshots.mts が PC の全体撮影で隠すときの目印にしている。
 */
export function CoupleNav() {
  const pathname = usePathname();
  const menuId = useId();
  const wrapperRef = useRef<HTMLLIElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  // 画面を移ったら閉じる。戻る・進むで元の画面に戻っても開き直さないよう、パスが変わった時点で false にする
  // （描画中に前回のパスと比べる React の推奨形。effect で閉じると一瞬開いた状態が描かれる）。
  const [shownPath, setShownPath] = useState(pathname);
  if (shownPath !== pathname) {
    setShownPath(pathname);
    setOpen(false);
  }
  // ↑↓で開いたとき、開いた直後に移すリンク（クリック・Enter・Space では移さない）。
  const focusOnOpen = useRef<'first' | 'last' | null>(null);
  const activeMore = activeCoupleNavItem(COUPLE_NAV_MORE, pathname);

  const menuLinks = () => Array.from(menuRef.current?.querySelectorAll('a') ?? []);
  const focusLink = (which: 'first' | 'last') => {
    const links = menuLinks();
    links[which === 'first' ? 0 : links.length - 1]?.focus();
  };
  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    if (focusOnOpen.current) {
      const which = focusOnOpen.current;
      focusOnOpen.current = null;
      const links = Array.from(menuRef.current?.querySelectorAll('a') ?? []);
      links[which === 'first' ? 0 : links.length - 1]?.focus();
    }
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const onMenuKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const links = menuLinks();
    const index = links.indexOf(document.activeElement as HTMLAnchorElement);
    const move: Record<string, number> = {
      ArrowDown: (index + 1) % links.length,
      ArrowUp: (index - 1 + links.length) % links.length,
      Home: 0,
      End: links.length - 1,
    };
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    } else if (event.key in move) {
      event.preventDefault();
      links[move[event.key]]?.focus();
    }
  };

  return (
    <nav
      aria-label="主要メニュー"
      className="no-print fixed inset-x-0 bottom-0 z-10 border-t border-border-light bg-surface"
    >
      <ul className="mx-auto flex max-w-phone">
        {COUPLE_NAV_PRIMARY.map((item) => {
          const active = isCoupleNavActive(item, pathname);
          return (
            <li key={item.href} className="-mt-px min-w-0 flex-1">
              <Link
                href={item.href}
                prefetch={false}
                aria-current={active ? 'page' : undefined}
                className={`${TAB_CLASS} text-center ${tabState(active)}`}
              >
                <NavIcon paths={item.icon} active={active} />
                {item.label}
              </Link>
            </li>
          );
        })}
        <li
          ref={wrapperRef}
          className="relative -mt-px min-w-0 flex-1"
          onBlur={(event) => {
            if (open && !event.currentTarget.contains(event.relatedTarget as Node | null)) {
              setOpen(false);
            }
          }}
        >
          <button
            ref={buttonRef}
            type="button"
            aria-expanded={open}
            aria-controls={menuId}
            onClick={() => setOpen(!open)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && open) {
                event.preventDefault();
                close(false);
              } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault();
                const which = event.key === 'ArrowDown' ? 'first' : 'last';
                if (open) {
                  focusLink(which);
                } else {
                  focusOnOpen.current = which;
                  setOpen(true);
                }
              }
            }}
            className={`${TAB_CLASS} ${
              activeMore
                ? 'border-primary font-bold text-primary'
                : `border-transparent ${open ? 'text-text-primary' : 'text-text-muted'}`
            }`}
          >
            <NavIcon paths={COUPLE_NAV_MORE_ICON} active={Boolean(activeMore)} />
            <span>
              その他
              {activeMore && <span className="sr-only">（表示中: {activeMore.label}）</span>}
            </span>
          </button>
          <ul
            ref={menuRef}
            id={menuId}
            hidden={!open}
            aria-label="その他のメニュー"
            onKeyDown={onMenuKeyDown}
            className="absolute right-2 bottom-full mb-2 w-52 max-w-[calc(100vw-16px)] overflow-hidden rounded-card border border-border-light bg-surface py-1 shadow-lg"
          >
            {COUPLE_NAV_MORE.map((item) => {
              const active = isCoupleNavActive(item, pathname);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    prefetch={false}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => close(active)}
                    className={`flex min-h-12 items-center gap-3 border-l-4 px-4 py-2 text-body ${
                      active
                        ? 'border-primary bg-hero-bg font-bold text-primary'
                        : 'border-transparent text-text-primary hover:bg-field-filled-bg'
                    }`}
                  >
                    <NavIcon paths={item.icon} active={active} size={20} />
                    <span className="flex-1">{item.label}</span>
                    {active && <NavIcon paths={['M5 12l5 5l10 -10']} active size={18} />}
                  </Link>
                </li>
              );
            })}
          </ul>
        </li>
      </ul>
    </nav>
  );
}
