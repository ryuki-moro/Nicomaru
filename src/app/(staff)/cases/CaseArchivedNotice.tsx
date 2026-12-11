'use client';

/**
 * 案件をアーカイブして一覧へ戻った直後にだけ出す知らせ。
 *
 * アーカイブ後は `?archived=1` を付けて一覧へ戻る。最初に表示したときにこの値を読み、
 * すぐに URL から外す。再読み込みや、条件を変えて絞り込んだときには出ない。
 * 作りは案件変更後の知らせ（CaseUpdatedNotice）と同じ。
 */
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

import { CASE_ARCHIVED_PARAM } from './caseListLinks';

export function CaseArchivedNotice() {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const archived = searchParams.get(CASE_ARCHIVED_PARAM) === '1';
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!archived) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setVisible(true);
    const url = new URL(window.location.href);
    url.searchParams.delete(CASE_ARCHIVED_PARAM);
    window.history.replaceState(
      window.history.state,
      '',
      `${url.pathname}${url.search}${url.hash}`,
    );
  }, [archived, pathname]);

  // 読み上げられるよう、知らせの枠は常に置き、中身だけを出し入れする
  return (
    <div role="status">
      {visible && (
        <div className="banner-info">
          <span>アーカイブしました</span>
        </div>
      )}
    </div>
  );
}
