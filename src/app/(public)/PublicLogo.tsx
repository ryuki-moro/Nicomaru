'use client';

import Link from '@/components/Link';
import { usePathname } from 'next/navigation';

/**
 * 外枠のロゴ。ログイン画面へ戻れるようにするが、ゲストの出欠回答（/rsvp）では
 * ログインと関係のない人が開くため、リンクにしない。
 */
export function PublicLogo() {
  const pathname = usePathname();
  const className = 'text-logo font-bold text-text-primary';
  if (pathname.startsWith('/rsvp/')) return <span className={className}>Bellink</span>;
  return (
    <Link href="/login" className={className}>
      Bellink
    </Link>
  );
}
