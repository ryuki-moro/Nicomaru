/**
 * 案件一覧（K01）の表示文言。PCの表とスマホのカードで同じ文言を使うためにここへ置く。
 */
import { todayInJst } from '@/lib/format';

/** 挙式日の翌日から「式後」（挙式日の当日はまだ準備中）。 */
export function isPostWedding(weddingDate: string): boolean {
  return weddingDate < todayInJst();
}

/** やることの進捗。やることが1件もない案件は「0 / 0 件」ではなく「未割当」と示す。 */
export function caseProgressLabel(done: number, total: number): string {
  if (total === 0) return '未割当';
  return `${done} / ${total} 件（${Math.round((done / total) * 100)}%）`;
}
