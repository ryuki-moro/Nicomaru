'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/** 下部固定ナビの高さ（約56px）に余白を足した分。ここより下は見えていないものとして扱う。 */
const BOTTOM_NAV_CLEARANCE = 80;
/** 見出しと1件目のカードが入る高さ。これが見えていれば「選んだ日の中身が見えた」とみなす。 */
const VISIBLE_HEIGHT = 160;

/**
 * カレンダーで選んだ日のやることの一覧。
 * スマホではカレンダーだけで1画面が埋まり、日付を押しても一覧が画面外のままになるため、
 * 日付を選び直したときだけ一覧の頭が見える位置までスクロールする。
 * 最初の表示ではスクロールしない（開いた直後に画面が動くと現在地を見失うため）。
 */
export function SelectedDaySection({
  selectedDate,
  children,
}: {
  selectedDate: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const shownDate = useRef(selectedDate);

  useEffect(() => {
    if (shownDate.current === selectedDate) return;
    shownDate.current = selectedDate;
    const element = ref.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const overflow =
      rect.top +
      Math.min(rect.height, VISIBLE_HEIGHT) -
      (window.innerHeight - BOTTOM_NAV_CLEARANCE);
    if (overflow <= 0) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollBy({ top: overflow, behavior: reduceMotion ? 'auto' : 'smooth' });
  }, [selectedDate]);

  return <div ref={ref}>{children}</div>;
}
