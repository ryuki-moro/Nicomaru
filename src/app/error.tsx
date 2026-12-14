'use client';

import { UnexpectedError } from '@/components/layout/UnexpectedError';

/** 画面の描画中の予期しない例外を受ける（ルートレイアウトの内側）。 */
export default function AppError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <UnexpectedError {...props} />;
}
