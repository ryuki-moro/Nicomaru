/**
 * K02 案件詳細の「AIの補助」（Issue #118、9-8 リスケ / 9-9 引継ぎ / 9-10 テンプレート案）の見出しと開閉。
 *
 * 3つの案は毎回見るものではないので、1つの「AIの補助」にまとめて初期状態は閉じ、
 * ページの最後（席次の後）に置く（docs/ui-review/info-load 高-3）。
 * 中身（CaseAiPanelsBody）は閉じている間は使わないため、開いたときに初めて読み込み、
 * 案件詳細を開いたときに読み込むスクリプトを減らす。見出しは最初から描くので、読み込みで位置はずれない。
 */
'use client';

import { Suspense, lazy, useState } from 'react';

import type { CaseAiPanelsProps } from './CaseAiPanelsBody';

const loadBody = () => import('./CaseAiPanelsBody');
const CaseAiPanelsBody = lazy(loadBody);

export function CaseAiPanels(props: CaseAiPanelsProps) {
  // リスケジュール案は、遅れているやることが無く AI にも頼めないときは出さない（中身と同じ条件）
  const showReschedule =
    props.rescheduleShifts.length > 0 || props.aiAvailable || props.rescheduleJob !== null;
  const parts = [
    '引継ぎサマリー',
    ...(showReschedule ? ['リスケジュール案'] : []),
    'テンプレート案',
  ];
  // AI に依頼中・失敗した結果があるときは、読み込み直しても見えるよう開いた状態で始める。
  // open は初回の値だけ渡し、以降の開け閉めは利用者に任せる。
  const [initiallyOpen] = useState(() =>
    [props.handoverJob, props.rescheduleJob, props.templateJob].some(
      (j) => j !== null && j.status !== 'done' && j.status !== 'confirmed',
    ),
  );
  // 一度開いたら閉じても中身を残す（入力中の日付や依頼中の様子を失わないため）
  const [opened, setOpened] = useState(initiallyOpen);

  return (
    <section id="ai" aria-labelledby="ai-heading" className="card scroll-mt-14">
      <details
        className="group"
        open={initiallyOpen || undefined}
        onToggle={(e) => {
          if (e.currentTarget.open) setOpened(true);
        }}
      >
        {/* summary を flex にすると既定の ▶ が消えるので、開閉の目印を右端に自前で置く */}
        <summary
          className="flex min-h-[44px] cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 [&::-webkit-details-marker]:hidden"
          // 押す直前に読み込みを始め、開いたときの待ちを短くする
          onPointerEnter={() => void loadBody()}
          onFocus={() => void loadBody()}
        >
          <h2 id="ai-heading" className="section-head">
            AIの補助
          </h2>
          <span className="order-last basis-full text-label text-text-muted">
            {parts.join('・')}（要確認）
            {props.aiAvailable ? '' : '／AIは現在使えません'}
          </span>
          <span className="ml-auto flex shrink-0 items-center gap-1 text-body text-text-secondary">
            <span className="group-open:hidden">開く</span>
            <span className="hidden group-open:inline">閉じる</span>
            <span aria-hidden="true" className="transition-transform group-open:rotate-180">
              ▾
            </span>
          </span>
        </summary>
        {opened && (
          <Suspense
            fallback={
              <p role="status" className="mt-3 text-body text-text-muted">
                読み込み中…
              </p>
            }
          >
            <CaseAiPanelsBody {...props} />
          </Suspense>
        )}
      </details>
    </section>
  );
}
