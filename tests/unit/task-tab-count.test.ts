import { describe, expect, it } from 'vitest';

import { TASK_FILTER_TAB_ALWAYS_SHOWN, TASK_FILTER_TABS } from '@/lib/constants';
import { taskTabCount, visibleTaskFilterTabs } from '@/lib/task-display';

describe('状態フィルタの件数', () => {
  const counts = { not_started: 3, needs_fix: 1, waived: 2 };

  it('「すべて」は除外する状態以外を合計する', () => {
    expect(taskTabCount(null, counts, ['waived'])).toBe(4);
  });

  it('状態ごとのタブはその状態だけを数え、該当なしは0件にする', () => {
    expect(taskTabCount(['needs_fix'], counts, ['waived'])).toBe(1);
    expect(taskTabCount(['waived'], counts, ['waived'])).toBe(2);
    expect(taskTabCount(['confirmed'], counts, ['waived'])).toBe(0);
  });
});

describe('出す絞り込み（#346）', () => {
  const keys = (current: string, counts: Record<string, number>) =>
    visibleTaskFilterTabs(TASK_FILTER_TABS, current, counts, TASK_FILTER_TAB_ALWAYS_SHOWN).map(
      (tab) => tab.key,
    );

  it('「未提出」「済んだもの」の2つを基本にし、修正のお願い・確認待ちは件数があるときだけ出す', () => {
    expect(keys('upcoming', { upcoming: 5, needs_fix: 0, waiting: 0, done: 2 })).toEqual([
      'upcoming',
      'done',
    ]);
    expect(keys('upcoming', { upcoming: 5, needs_fix: 1, waiting: 2, done: 2 })).toEqual([
      'upcoming',
      'needs_fix',
      'waiting',
      'done',
    ]);
  });

  it('0件の絞り込みは出さないが、既定の「未提出」は0件でも出す', () => {
    expect(keys('upcoming', { upcoming: 0, needs_fix: 0, waiting: 0, done: 0 })).toEqual([
      'upcoming',
    ]);
  });

  it('いま開いている絞り込みは0件でも出す', () => {
    expect(keys('needs_fix', { upcoming: 3, needs_fix: 0, waiting: 0, done: 0 })).toEqual([
      'upcoming',
      'needs_fix',
    ]);
  });

  it('件数は「未提出」が未着手と修正のお願い、「確認待ち」が提出済み、「済んだもの」が確認済と対応不要', () => {
    const counts = { not_started: 3, submitted: 1, needs_fix: 1, confirmed: 2, waived: 1 };
    const [upcoming, needsFix, waiting, done] = TASK_FILTER_TABS.map((tab) =>
      taskTabCount(tab.statuses, counts, []),
    );
    expect([upcoming, needsFix, waiting, done]).toEqual([4, 1, 1, 3]);
  });
});
