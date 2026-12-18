'use client';
import { useEffect, useRef } from 'react';

import { staffNavItemsFor } from '@/components/layout/staffNavItems';
import type { Role } from '@/lib/constants';
import Link from '@/components/Link';
import { usePathname } from 'next/navigation';
/** planner／admin／system_admin 側の全画面に常設するグローバルナビ（ヘッダー内の横並び）。項目は staffNavItems.ts。 */
export function StaffNav({ role }: { role: Role }) {
  const pathname = usePathname();
  const items = staffNavItemsFor(role);
  const listRef = useRef<HTMLUListElement>(null);
  const activeRef = useRef<HTMLAnchorElement>(null);
  // 横に流したときも、いまいる画面の項目は画面の中に入れておく。
  // scrollIntoView はページ全体も縦に動かす（#ai などのページ内リンクで開いたとき上へ戻る）ので、
  // ナビの横位置だけを動かす
  useEffect(() => {
    const list = listRef.current;
    const active = activeRef.current;
    if (!list || !active) return;
    const left = active.offsetLeft - list.offsetLeft;
    const right = left + active.offsetWidth;
    if (left < list.scrollLeft) list.scrollLeft = left;
    else if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth;
  }, [pathname]);
  return (
    <nav aria-label="メインメニュー" className="mx-auto w-full max-w-6xl px-4">
      {/* スマホ幅では折り返すと2段になり、本文が始まる位置を押し下げていた（info-load 中-1）。
          640px 未満は1段に並べ、入りきらない項目（式場管理者の6項目など）は横に流す。
          プランナーの4項目は、左右の余白を詰めて390px幅の1段に収まる */}
      <ul
        ref={listRef}
        className="flex gap-x-1 overflow-x-auto overflow-y-hidden max-sm:-mx-2 sm:flex-wrap"
      >
        {items.map((item) => {
          const active = [item.href, ...(item.match ?? [])].some(
            (href) => pathname === href || pathname.startsWith(`${href}/`),
          );
          return (
            <li key={item.href}>
              {/* 現在地は色だけでなく太字と下線（バー）でも示す */}
              <Link
                ref={active ? activeRef : undefined}
                href={item.href}
                prefetch={false}
                aria-current={active ? 'page' : undefined}
                className={`relative block whitespace-nowrap border-b-2 px-2 py-2 text-label transition-colors after:absolute after:inset-x-0 after:content-[''] max-sm:flex max-sm:min-h-11 max-sm:items-center max-sm:after:inset-y-0 sm:-mb-px sm:px-3 sm:after:-inset-y-1 ${
                  active
                    ? 'border-primary font-bold text-primary'
                    : 'border-transparent text-text-secondary hover:text-text-primary'
                }`}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
