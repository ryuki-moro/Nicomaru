'use client';

/**
 * 画面の描画中に起きた予期しない例外の案内（app/error.tsx・app/global-error.tsx で共有）。
 *
 * 文言は P04 エラーページ（app/error/page.tsx）の FALLBACK と同じにする。
 * 例外の中身は利用者に出さず、問い合わせ用に Next.js が付ける digest だけを出す。
 * サーバーで起きた例外は、サーバーログにも同じ digest が出るので突き合わせられる。
 */
import { useRouter } from 'next/navigation';
import { startTransition, useEffect } from 'react';

export function UnexpectedError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();
  useEffect(() => {
    console.error('[error] 画面を表示できませんでした', error);
  }, [error]);

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-bg">
      <div className="screen flex flex-col gap-4">
        <div className="card flex flex-col gap-2 text-center">
          <h1 className="text-title font-bold text-text-primary">ページを表示できませんでした</h1>
          <p className="text-body text-text-secondary">
            一時的な問題が起きている可能性があります。しばらく時間をおいてから、もう一度お試しください。
          </p>
          {error.digest && (
            <p className="text-caption text-text-secondary">お問い合わせ番号: {error.digest}</p>
          )}
        </div>
        <button
          type="button"
          className="btn-primary"
          onClick={() =>
            // reset() だけでは画面を描き直すだけなので、サーバーでの読み込みからやり直す
            startTransition(() => {
              router.refresh();
              reset();
            })
          }
        >
          もう一度試す
        </button>
        {/* 画面の状態が壊れている可能性があるので、Link でなく読み込み直しで移る */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- 上の理由で意図的に <a> を使う */}
        <a href="/" className="btn-secondary text-center">
          トップへ戻る
        </a>
      </div>
    </div>
  );
}
