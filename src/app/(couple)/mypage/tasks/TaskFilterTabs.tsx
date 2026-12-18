/**
 * M02 の状態フィルタタブ。
 *
 * 正本: 基本設計書 Version 1.2 4-3「M02 宿題・提出物一覧」。
 *   タブの並びと表示名は表6-9 を唯一の対応表とする constants.TASK_FILTER_TABS に従い、
 *   ここで独自のラベルを作らない（12-2 単一ソース化）。
 *
 * 0件の絞り込みは読むだけ損なので出さない。ただし既定の「未提出」と、
 * いま開いている絞り込みは0件でも出す（どこにいるか分からなくなるため。#346）。
 *
 * 絞り込み自体はサーバー側の select で行うため、本コンポーネントは
 * 「いまどのタブか」を URL の ?tab= に載せ替えるだけの薄い部品にしている。
 * 状態を持たないので、戻る操作やリロードでも選択が保たれる。
 */
'use client';

import Link from '@/components/Link';

import { taskListHref } from '@/app/(couple)/mypage/tasks/taskLinks';

import { TASK_FILTER_TAB_ALWAYS_SHOWN, TASK_FILTER_TABS } from '@/lib/constants';
import { visibleTaskFilterTabs } from '@/lib/task-display';

export function TaskFilterTabs({
  current,
  counts,
}: {
  current: string;
  /** タブのキー → 件数。開く前に何件あるかを分かるようにし、0件のタブを隠す */
  counts: Readonly<Record<string, number>>;
}) {
  return (
    <nav aria-label="状態で絞り込む" className="mb-3">
      <ul className="flex flex-wrap gap-2">
        {visibleTaskFilterTabs(TASK_FILTER_TABS, current, counts, TASK_FILTER_TAB_ALWAYS_SHOWN).map(
          (tab) => {
            const active = tab.key === current;
            const count = counts[tab.key] ?? 0;
            return (
              <li key={tab.key}>
                <Link
                  href={taskListHref({ tab: tab.key, page: 1 })}
                  aria-current={active ? 'page' : undefined}
                  scroll={false}
                  // 指で押しやすいよう高さ44pxを確保する（.badge の上下余白だけだと24px前後になる）
                  className={`badge min-h-11 gap-1 px-[14px] text-body ${
                    active
                      ? 'bg-primary font-bold text-white'
                      : 'border border-border-light bg-surface text-text-secondary'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span>
                    {count}
                    <span className="sr-only">件</span>
                  </span>
                </Link>
              </li>
            );
          },
        )}
      </ul>
    </nav>
  );
}
