/**
 * M03 宿題詳細への行き来（docs/ui-review/p2/back-navigation.md）。
 *
 * M03 へはマイページ（次にやること）・宿題一覧・準備タイムライン（関連宿題を見る）から入る。
 * 「戻る」が宿題一覧に固定だと、ほかの画面から来た人が元の画面へ戻れないため、
 * 入口を ?from= で受け取り、「戻る」の行き先にする。
 *
 * from は決まったキーだけを受け付け、URL をそのまま戻り先に使わない
 * （任意のURLを渡せると、外のサイトへ誘導するリンクを作れてしまう）。
 * router.back() を使わないのは、URL を直接開いたときやリロード後に、
 * 履歴の前がアプリの外（メールやLINE）になることがあるため。
 */
import { TASK_FILTER_TABS } from '@/lib/constants';
import { MAX_LIST_PAGE, resolvePage } from '@/lib/pagination';

const ORIGINS = {
  home: '/mypage',
  timeline: '/mypage/timeline',
} as const;

export type TaskOrigin = keyof typeof ORIGINS | 'tasks';

interface TaskListState {
  tab: string;
  page: number;
}

const TASK_LIST = '/mypage/tasks';

/** M03 へのリンク。入口が一覧なら、そのときの絞り込みとページも渡す。 */
export function taskDetailHref(
  taskId: string,
  from?: TaskOrigin,
  listState?: TaskListState,
): string {
  if (!from) return `${TASK_LIST}/${taskId}`;

  const query = new URLSearchParams({ from });
  if (from === 'tasks' && listState) {
    if (listState.tab !== 'all') query.set('tab', listState.tab);
    if (listState.page > 1) query.set('page', String(listState.page));
  }
  return `${TASK_LIST}/${taskId}?${query.toString()}`;
}

/** 詳細画面のクエリから「戻る」の行き先を決める。任意URLは戻り先に使わない。 */
export function taskBackHref(
  from: string | string[] | undefined,
  tab?: string | string[],
  page?: string | string[],
): string {
  const key = typeof from === 'string' ? from : undefined;
  if (key && Object.hasOwn(ORIGINS, key)) return ORIGINS[key as keyof typeof ORIGINS];
  if (key !== 'tasks') return TASK_LIST;

  const tabKey = typeof tab === 'string' ? tab : tab === undefined ? 'all' : undefined;
  if (!tabKey || !TASK_FILTER_TABS.some((item) => item.key === tabKey)) return TASK_LIST;

  if (page !== undefined) {
    if (typeof page !== 'string' || !/^[0-9]+$/.test(page)) return TASK_LIST;
    const parsedPage = Number(page);
    if (!Number.isSafeInteger(parsedPage) || parsedPage < 1 || parsedPage > MAX_LIST_PAGE)
      return TASK_LIST;
  }

  const resolvedPage = resolvePage(page);
  const query = new URLSearchParams();
  if (tabKey !== 'all') query.set('tab', tabKey);
  if (resolvedPage > 1) query.set('page', String(resolvedPage));
  const search = query.toString();
  return search ? `${TASK_LIST}?${search}` : TASK_LIST;
}

/** 提出後に戻る宿題一覧。提出した宿題の ID を渡し、一覧の上で「提出しました」を出す。 */
export function submittedListHref(taskId: string): string {
  return `${TASK_LIST}?submitted=${taskId}`;
}
