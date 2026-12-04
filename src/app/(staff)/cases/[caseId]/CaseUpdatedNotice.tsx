'use client';

/**
 * 案件変更（K04）で保存に成功して詳細へ戻った直後にだけ出す知らせ（#395）。
 *
 * 保存後は `?updated=1` を付けて詳細へ戻る。最初に表示したときにこの値を読み、
 * すぐに URL から外す。再読み込みや、ほかの案件を開いたときには出ない。
 * キャンセル・入力エラーでは `updated` を付けないので出ない。
 * 表示中に画面が更新（router.refresh）されても消えないよう、最初の値を state に持つ。
 */
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

import { CASE_UPDATED_PARAM } from '../caseListLinks';

export function CaseUpdatedNotice() {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const updated = searchParams.get(CASE_UPDATED_PARAM) === '1';
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!updated) return;
    // 空の知らせ枠を描いたあとに文言を入れ、読み上げソフトに知らせる。
    // URL の印は一度きりの合図で、派生した状態ではない
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setVisible(true);
    const url = new URL(window.location.href);
    url.searchParams.delete(CASE_UPDATED_PARAM);
    window.history.replaceState(
      window.history.state,
      '',
      `${url.pathname}${url.search}${url.hash}`,
    );
  }, [updated, pathname]);

  // 読み上げられるよう、知らせの枠は常に置き、中身だけを出し入れする
  return (
    <div role="status">
      {visible && (
        <div className="banner-info mt-3">
          <span>案件情報を更新しました</span>
        </div>
      )}
    </div>
  );
}
