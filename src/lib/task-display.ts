import { type ReviewStatus, type SubmissionFormat, type TaskStatus } from '@/lib/constants';
import { daysBetween, type IsoDate } from '@/lib/services/schedule';

/** 一覧に表示する短い回答方法。提出画面の形式名とは用途を分ける。 */
export const TASK_ANSWER_METHOD_LABEL: Record<SubmissionFormat, string> = {
  select: '選ぶ',
  text: '入力する',
  file: 'ファイルを送る',
  none: '確認のみ',
};

/**
 * 回答が空のまま提出したときの理由。回答方法ごとに「何を直せばよいか」が分かる文言にする。
 * 確認のみ（none）は空の回答が無いため対象外。
 */
export const MISSING_ANSWER_REASON: Record<Exclude<SubmissionFormat, 'none'>, string> = {
  text: '回答を入力してください',
  select: '選んでください',
  file: 'ファイルを選んでください',
};

/**
 * 一時保存以外の提出が既にあるか（提出済み・不備あり・確認済み）。
 * このとき送信すると提出済みの内容が置き換わるため、ボタンと添付の表示を「再提出」にそろえる。
 */
export function isResubmission(latestReviewStatus: ReviewStatus | null | undefined): boolean {
  return latestReviewStatus != null && latestReviewStatus !== 'draft';
}

/** M03 の主ボタン。確認のみは「確認しました」、既に提出がある宿題は結果が分かる「再提出する」。 */
export function submitButtonLabel(
  format: SubmissionFormat,
  latestReviewStatus: ReviewStatus | null | undefined,
): string {
  if (format === 'none') return '確認しました';
  return isResubmission(latestReviewStatus) ? '再提出する' : '提出する';
}

/**
 * 確認のみのやることで「確認しました」を送り済みか（プランナーの確認待ち・確認済み）。
 * 済んでいれば、ボタンとひとこと欄は出さず、確認済みの表示と送ったひとことだけを見せる。
 */
export function isConfirmOnlyDone(
  format: SubmissionFormat,
  taskStatus: TaskStatus,
  latestReviewStatus: ReviewStatus | null | undefined,
): boolean {
  return (
    format === 'none' &&
    (taskStatus === 'submitted' || taskStatus === 'confirmed') &&
    isResubmission(latestReviewStatus)
  );
}

/** 完了・免除後には期限までの日数を表示しない。基準日は呼び出し側がJSTで渡す。 */
export function relativeTaskDeadline(
  dueDate: IsoDate,
  today: IsoDate,
  status: TaskStatus,
): string | null {
  if (status === 'confirmed' || status === 'waived') return null;

  const days = daysBetween(dueDate, today);
  if (days > 0) return `あと${days}日`;
  if (days === 0) return '今日まで';
  return `${-days}日過ぎています`;
}

/**
 * M02 の状態フィルタに出す件数。statuses が null のタブ（すべて）は、除外する状態以外の合計。
 * 件数の無い状態は 0 として数える。
 */
export function taskTabCount(
  statuses: readonly TaskStatus[] | null,
  counts: Partial<Record<TaskStatus, number>>,
  excludedFromAll: readonly TaskStatus[],
): number {
  const targets =
    statuses ?? (Object.keys(counts) as TaskStatus[]).filter((s) => !excludedFromAll.includes(s));
  return targets.reduce((sum, status) => sum + (counts[status] ?? 0), 0);
}

/**
 * M02 に出す絞り込み。0件のものは出さない。既定の「これから」と、
 * いま開いている絞り込みは0件でも出す（どこにいるか分からなくなるため。#346）。
 */
export function visibleTaskFilterTabs<T extends { key: string }>(
  tabs: readonly T[],
  current: string,
  counts: Readonly<Record<string, number>>,
  alwaysShown: string,
): T[] {
  return tabs.filter(
    (tab) => tab.key === current || tab.key === alwaysShown || (counts[tab.key] ?? 0) > 0,
  );
}
