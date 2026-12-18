import NextLink from 'next/link';
import type { ComponentProps } from 'react';

/**
 * アプリ内のリンク。`next/link` の代わりに使う（直接の読み込みは ESLint で止めている）。
 *
 * 先読み（prefetch）は既定で止める（#898）。全画面が動的なため先読みしてもクリック時の通信は省けず、
 * 先読みの要求ごとに本番 Worker が起動して、無料プランの CPU 10ms の余裕を食っていた（#879）。
 */
export default function Link({ prefetch = false, ...props }: ComponentProps<typeof NextLink>) {
  return <NextLink prefetch={prefetch} {...props} />;
}
