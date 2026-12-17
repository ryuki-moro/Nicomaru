import type { GuestSummary } from '@/lib/services/guests';

export interface GuestCountComparison {
  /** 出欠回答の「ご出席」人数（大人・子ども・幼児の内訳つき） */
  attending: string;
  /** 登録した人数と食い違うときだけ入る（出席のほうが多い／少ない） */
  mismatch: string | null;
}

/**
 * 案件に登録した人数と、出欠回答のご出席人数を並べる。回答がまだ無ければ null（何も出さない）。
 * 登録した人数は出欠から上書きしない。食い違いは知らせるだけ。
 */
export function compareGuestCount(
  guestCount: number | null,
  summary: GuestSummary,
): GuestCountComparison | null {
  if (summary.responses === 0) return null;
  const { adult, child, infant } = summary.byAge;
  const attending = `ご出席 ${summary.attendingPeople}名（大人${adult}・子ども${child}・幼児${infant}）`;
  if (guestCount == null) return { attending, mismatch: null };
  const diff = summary.attendingPeople - guestCount;
  if (diff === 0) return { attending, mismatch: null };
  return {
    attending,
    mismatch: diff > 0 ? `出席が${diff}名多い` : `出席が${-diff}名少ない`,
  };
}
