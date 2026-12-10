/**
 * M03 宿題詳細への行き来（docs/ui-review/p2/back-navigation.md）。
 *
 * M03 へはマイページ（次にやること）・宿題一覧・準備タイムライン（関連宿題を見る）から入る。
 * 「戻る」が宿題一覧に固定だと、ほかの画面から来た人が元の画面へ戻れないため、
 * 入口を ?from= で受け取り、「戻る」の行き先にする。
 *
 * 宿題一覧から入ったときは from を付けず、一覧の絞り込み（?tab=）とページ（?page=）を
 * そのまま詳細の URL に載せて、「戻る」で同じタブ・同じページへ戻す（#301）。
 *
 * from・tab・page は決まった値だけを受け付け、URL をそのまま戻り先に使わない
 * （任意のURLを渡せると、外のサイトへ誘導するリンクを作れてしまう）。
 * router.back() を使わないのは、URL を直接開いたときやリロード後に、
 * 履歴の前がアプリの外（メールやLINE）になることがあるため。
 */
import { TASK_FILTER_TABS } from '@/lib/constants';
import { resolvePage } from '@/lib/pagination';
import { isoDate } from '@/lib/validation';

const ORIGINS = {
  home: '/mypage',
  timeline: '/mypage/timeline',
} as const;

export type TaskOrigin = keyof typeof ORIGINS;

/** 宿題一覧のいまの表示（状態タブとページ）。 */
export interface TaskListState {
  tab: string;
  page: number;
}

/** 「戻る」の行き先を決めるために詳細画面が受け取るクエリ。 */
export interface TaskBackQuery {
  from?: string | string[];
  date?: string | string[];
  tab?: string | string[];
  page?: string | string[];
}

const TASK_LIST = '/mypage/tasks';

/** 既定の絞り込み（これから）。URL に ?tab= が無いときはこれを開く。 */
const DEFAULT_TAB = TASK_FILTER_TABS[0].key;

/** 既定（これから・1ページ目）の値は付けず、URL を短く保つ。 */
function listQuery(state: TaskListState | undefined): string {
  const query = new URLSearchParams();
  if (state && state.tab !== DEFAULT_TAB) query.set('tab', state.tab);
  if (state && state.page > 1) query.set('page', String(state.page));
  return query.toString();
}

/** 宿題一覧の URL。ページ送りのリンクと「戻る」で同じ形にする。 */
export function taskListHref(state?: TaskListState): string {
  const search = listQuery(state);
  return search ? `${TASK_LIST}?${search}` : TASK_LIST;
}

/**
 * M03 へのリンク。ホーム・タイムラインからは from を、
 * 宿題一覧からは一覧の表示（タブ・ページ）を付ける。
 */
export function taskDetailHref(
  taskId: string,
  from?: TaskOrigin | TaskListState | { calendarDate: string },
): string {
  const base = `${TASK_LIST}/${taskId}`;
  if (typeof from === 'string') return `${base}?from=${from}`;
  if (from && 'calendarDate' in from) {
    return `${base}?${new URLSearchParams({ from: 'calendar', date: from.calendarDate })}`;
  }
  const search = listQuery(from);
  return search ? `${base}?${search}` : base;
}

/** ?tab= のうち、一覧に実在するタブのキーだけを通す。 */
function resolveListTab(raw: string | string[] | undefined): string {
  const key = typeof raw === 'string' ? raw : undefined;
  return TASK_FILTER_TABS.find((tab) => tab.key === key)?.key ?? DEFAULT_TAB;
}

/**
 * 詳細画面のクエリから「戻る」の行き先を決める。
 * from が決まったキーならその画面へ。from が無効なら宿題一覧の初期表示へ。
 * from がなければ宿題一覧へ戻し、有効なタブ・ページだけを引き継ぐ
 * （知らない値は既定のタブ・1ページ目へ寄せる）。
 */
export function taskBackHref(query: TaskBackQuery = {}): string {
  const from = typeof query.from === 'string' ? query.from : undefined;
  if (from === 'calendar') {
    const date = isoDate.safeParse(query.date);
    return `${ORIGINS.timeline}?view=calendar${date.success ? `&date=${date.data}` : ''}`;
  }
  if (from && Object.hasOwn(ORIGINS, from)) return ORIGINS[from as TaskOrigin];
  if (query.from !== undefined) return TASK_LIST;
  return taskListHref({ tab: resolveListTab(query.tab), page: resolvePage(query.page) });
}

/** 提出後に戻る宿題一覧。提出した宿題の ID を渡し、一覧の上で「提出しました」を出す。 */
export function submittedListHref(taskId: string): string {
  return `${TASK_LIST}?submitted=${taskId}`;
}
