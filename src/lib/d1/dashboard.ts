import type { D1Database } from '@cloudflare/workers-types';
import type { AppUser } from '@/lib/auth/session';
import type { RiskLevel, TaskStatus } from '@/lib/constants';
import { RISK_LEVEL_RANK } from '@/lib/constants';
import type { RiskReasonView } from '@/components/ui/RiskBadge';
import { readPii } from '@/lib/crypto';
import { forbidden } from '@/lib/errors';
import { readJson } from '@/lib/json';
import { formatCoupleNames, todayInJst } from '@/lib/format';
import { scope } from './cases';
import { recalculateCaseRiskD1 } from './risk';

/** ダッシュボードの「今日の作業」に出す件数（それ以上は各画面へ） */
export const TODAY_WORK_LIMIT = 5;

interface TodayWorkRow {
  case_id: string;
  case_code: string;
  names: string;
  title: string;
  due_date: string;
}

export async function dashboard(db: D1Database, user: AppUser) {
  if (user.role === 'couple') throw forbidden();
  const loadRows = () =>
    db
      .prepare(
        `SELECT c.id,c.case_code,c.wedding_date,c.primary_planner_id,
    (SELECT count(*) FROM case_tasks t WHERE t.case_id=c.id AND t.status IN ('not_started','needs_fix')) AS unsubmitted,
    (SELECT count(*) FROM task_submissions s JOIN case_tasks t ON t.id=s.case_task_id WHERE t.case_id=c.id AND s.review_status='submitted' AND s.is_latest=1 AND t.status<>'waived') AS pending_review,
    (SELECT json_group_array(json_object('partnerRole',cp.partner_role,'fullName',cp.full_name)) FROM couple_profiles cp WHERE cp.case_id=c.id) AS names,
    r.score_value,r.score_level,r.reasons,r.calculated_at
    FROM wedding_cases c LEFT JOIN risk_score_snapshots r ON r.case_id=c.id AND r.is_current=1
    WHERE c.archived_at IS NULL AND ${scope}`,
      )
      .bind(user.id)
      .all<{
        id: string;
        case_code: string;
        wedding_date: string;
        primary_planner_id: string;
        unsubmitted: number;
        pending_review: number;
        names: string;
        score_value: number | null;
        score_level: RiskLevel | null;
        reasons: string | null;
        calculated_at: string | null;
      }>();
  let rows = await loadRows();
  // 未算出の案件は表示のたびに算出し、遅れそうな案件から漏れないようにする
  const missing = rows.results.filter((r) => !r.score_level);
  if (missing.length > 0) {
    await Promise.allSettled(missing.map((r) => recalculateCaseRiskD1(db, r.id)));
    rows = await loadRows();
  }
  // 挙式日を過ぎた案件はフォローの対象にしない
  const today = todayInJst();
  const followUps = rows.results
    .filter((r) => r.score_level && r.score_level !== 'low' && r.wedding_date >= today)
    .map((r) => ({
      caseId: r.id,
      caseCode: r.case_code,
      weddingDate: r.wedding_date,
      coupleName: formatCoupleNames(
        readJson<{ partnerRole: string; fullName: string | null }[]>(r.names, []).map((p) => ({
          partnerRole: p.partnerRole,
          fullName: readPii(p.fullName),
        })),
      ),
      scoreValue: r.score_value ?? 0,
      scoreLevel: r.score_level!,
      reasons: readJson<RiskReasonView[]>(r.reasons, []),
      calculatedAt: r.calculated_at,
      isMine: r.primary_planner_id === user.id,
    }))
    .sort(
      (a, b) =>
        RISK_LEVEL_RANK[b.scoreLevel] - RISK_LEVEL_RANK[a.scoreLevel] ||
        b.scoreValue - a.scoreValue ||
        a.weddingDate.localeCompare(b.weddingDate) ||
        a.caseId.localeCompare(b.caseId),
    );
  // 今日の作業。確認待ちの提出物と未提出のやることを、期限の近い順に上位数件だけ引く
  const names = `(SELECT json_group_array(cp.full_name) FROM (SELECT full_name FROM couple_profiles WHERE case_id=c.id ORDER BY is_primary_contact DESC) cp)`;
  const [pendingTop, dueTop] = await Promise.all([
    db
      .prepare(
        `SELECT s.id AS submission_id,t.title,t.due_date,c.id AS case_id,c.case_code,${names} AS names
    FROM task_submissions s JOIN case_tasks t ON t.id=s.case_task_id JOIN wedding_cases c ON c.id=t.case_id
    WHERE s.review_status='submitted' AND s.is_latest=1 AND t.status<>'waived' AND c.archived_at IS NULL AND ${scope}
    ORDER BY t.due_date,s.submitted_at,s.id LIMIT ?`,
      )
      .bind(user.id, TODAY_WORK_LIMIT)
      .all<TodayWorkRow & { submission_id: string }>(),
    db
      .prepare(
        `SELECT t.id AS task_id,t.title,t.due_date,t.status,c.id AS case_id,c.case_code,${names} AS names
    FROM case_tasks t JOIN wedding_cases c ON c.id=t.case_id
    WHERE t.status IN ('not_started','needs_fix') AND c.archived_at IS NULL AND c.wedding_date>=? AND ${scope}
    ORDER BY t.due_date,t.display_order,t.id LIMIT ?`,
      )
      .bind(today, user.id, TODAY_WORK_LIMIT)
      .all<TodayWorkRow & { task_id: string; status: TaskStatus }>(),
  ]);
  const toWork = (r: TodayWorkRow) => ({
    caseId: r.case_id,
    caseCode: r.case_code,
    coupleName: readJson<string[]>(r.names, []).map(readPii).join('・'),
    title: r.title,
    dueDate: r.due_date,
  });
  return {
    pendingReviews: pendingTop.results.map((r) => ({
      ...toWork(r),
      submissionId: r.submission_id,
    })),
    dueTasks: dueTop.results.map((r) => ({ ...toWork(r), taskId: r.task_id, status: r.status })),
    caseCount: rows.results.length,
    // 下の「期限が近いやること」と同じ数え方（挙式前）。件数と一覧をずらさない
    unsubmittedCount: rows.results.reduce(
      (n, r) => (r.wedding_date >= today ? n + r.unsubmitted : n),
      0,
    ),
    // D02 の確認待ち一覧（pendingSubmissions）と同じ条件で数える。件数と一覧がずれないようにする
    pendingReviewCount: rows.results.reduce((n, r) => n + r.pending_review, 0),
    // 下の一覧と同じ数え方（注意以上・挙式前）。カードと一覧の件数をずらさない
    followUpCount: followUps.length,
    followUps,
  };
}
