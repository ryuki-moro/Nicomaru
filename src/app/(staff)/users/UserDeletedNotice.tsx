'use client';

/**
 * 利用者を削除して一覧へ戻った直後にだけ出す知らせ。
 *
 * 削除後は `?deleted=1` を付けて一覧へ戻る。最初に表示したときにこの値を読み、
 * すぐに URL から外す。再読み込みや、検索し直したときには出ない。
 * 作りは案件のアーカイブ後の知らせ（CaseArchivedNotice）と同じ。
 */
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

export const USER_DELETED_PARAM = 'deleted';

export function UserDeletedNotice() {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const deleted = searchParams.get(USER_DELETED_PARAM) === '1';
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!deleted) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setVisible(true);
    const url = new URL(window.location.href);
    url.searchParams.delete(USER_DELETED_PARAM);
    window.history.replaceState(
      window.history.state,
      '',
      `${url.pathname}${url.search}${url.hash}`,
    );
  }, [deleted, pathname]);

  // 読み上げられるよう、知らせの枠は常に置き、中身だけを出し入れする
  return (
    <div role="status">
      {visible && (
        <div className="banner-info">
          <span>削除しました</span>
        </div>
      )}
    </div>
  );
}
