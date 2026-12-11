'use client';
import { staffNavItemsFor } from '@/components/layout/staffNavItems';
import type { Role } from '@/lib/constants';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
/** planner／admin／system_admin 側の全画面に常設するグローバルナビ（ヘッダー内の横並び）。項目は staffNavItems.ts。 */
export function StaffNav({ role }: { role: Role }) {
  const pathname = usePathname();
  const items = staffNavItemsFor(role);
  return (
    <nav aria-label="メインメニュー" className="mx-auto w-full max-w-6xl px-4">
      {/* スマホ幅でも全項目が見えるよう、横スクロールではなく折り返す */}
      <ul className="flex flex-wrap gap-x-1">
        {items.map((item) => {
          const active = [item.href, ...(item.match ?? [])].some(
            (href) => pathname === href || pathname.startsWith(`${href}/`),
          );
          return (
            <li key={item.href}>
              {/* 現在地は色だけでなく太字と下線（バー）でも示す */}
              <Link
                href={item.href}
                prefetch={false}
                aria-current={active ? 'page' : undefined}
                className={`relative block border-b-2 sm:-mb-px px-3 py-2 max-sm:flex max-sm:min-h-11 max-sm:items-center text-label transition-colors after:absolute after:inset-x-0 sm:after:-inset-y-1 max-sm:after:inset-y-0 after:content-[''] ${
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
