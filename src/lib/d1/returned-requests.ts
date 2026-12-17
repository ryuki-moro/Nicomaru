/**
 * プランナーに差し戻された席次・演出を、ホームの「次にやること」に出すための読み取り。
 * 差し戻しを知らせるのはベルの通知だけだったため、見落とすと気づけない。
 */
import type { AppUser } from '@/lib/auth/session';
import type { D1Database } from '@cloudflare/workers-types';
import { assertVisible } from './seating';

export interface ReturnedRequest {
  kind: 'seating' | 'stage';
  title: string;
  /** プランナーからの修正のお願い（無いこともある） */
  feedback: string | null;
  href: string;
}

const REQUESTS: Record<ReturnedRequest['kind'], { title: string; href: string }> = {
  seating: { title: '席次の修正をお願いします', href: '/mypage/seating' },
  stage: { title: '演出の修正をお願いします', href: '/mypage/stage' },
};

/** 差し戻し中の席次・演出を、席次、演出の順で返す。 */
export async function loadReturnedRequests(
  db: D1Database,
  user: Pick<AppUser, 'id'>,
  caseId: string,
): Promise<ReturnedRequest[]> {
  await assertVisible(db, user, caseId);
  const [seating, stage] = await db.batch([
    db
      .prepare("SELECT feedback FROM seating_charts WHERE case_id=? AND status='returned'")
      .bind(caseId),
    db
      .prepare("SELECT feedback FROM stage_plans WHERE case_id=? AND status='returned'")
      .bind(caseId),
  ]);
  const found = (result: { results: unknown[] }, kind: ReturnedRequest['kind']) =>
    (result.results as { feedback: string | null }[]).slice(0, 1).map((row) => ({
      kind,
      ...REQUESTS[kind],
      feedback: row.feedback?.trim() || null,
    }));
  return [...found(seating!, 'seating'), ...found(stage!, 'stage')];
}
