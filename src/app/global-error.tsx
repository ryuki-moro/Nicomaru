'use client';

import { UnexpectedError } from '@/components/layout/UnexpectedError';
import './globals.css';

/** ルートレイアウト自体で起きた例外を受ける。レイアウトの代わりに html・body から描く。 */
export default function GlobalError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="ja">
      <body>
        <UnexpectedError {...props} />
      </body>
    </html>
  );
}
