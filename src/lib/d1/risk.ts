/**
 * src/lib/services/risk.ts (calculateRisk) をそのまま使う。
 * user_profiles.last_login_at が無いため、最終アクティビティは
 * 宿題提出・フォロー・連絡履歴の最新と、新郎新婦の最終ログイン
 * (better-auth の session.createdAt。ログイン成功時にだけ作られる) の最新を使う。
 * session は有効期限 (1時間) 後も参照されない限り残るが、ログアウトや期限切れ参照で
 * 消えうるため「残っている範囲の最終ログイン」であり、完全な履歴ではない。
 * 根拠 (reasons) は必ずスコアとセットで保存・返却する (既存仕様)。
 */
import type { D1Database } from '@cloudflare/workers-types';

import type { Importance, RiskLevel, TaskStatus } from '@/lib/constants';
import { notFound } from '@/lib/errors';
import { todayInJst } from '@/lib/format';
import { calculateRisk, type RiskInput, type RiskResult, type RiskRule } from '@/lib/services/risk';
import type { IsoDate } from '@/lib/services/schedule';

export interface RiskSnapshotView {
  score_value: number;
  score_level: RiskLevel;
  reasons: RiskResult['reasons'];
  calculated_at: string;
  is_current: boolean;
}

interface RuleRow {
  id: string;
  name: string;
  condition_key: string;
  level: RiskLevel;
  score_delta: number;
  priority: number;
  params: string;
  description: string | null;
  active: number;
  venue_id: string | null;
}

/** 式場別ルールが共通 (venue_id NULL) を condition_key 単位で上書きする (riskStore と同規則)。 */
export async function loadRiskRulesD1(db: D1Database, venueId: string): Promise<RiskRule[]> {
  const { results } = await db
    .prepare(
      'SELECT * FROM risk_rules WHERE active=1 AND (venue_id IS NULL OR venue_id=?) ORDER BY priority DESC',
    )
    .bind(venueId)
    .all<RuleRow>();
  const byKey = new Map<string, RiskRule>();
  // 共通を先に、式場別を後に置くため priority 順ではなく venue 順で畳む。
  const sorted = [...results].sort(
    (a, b) => (a.venue_id === null ? 0 : 1) - (b.venue_id === null ? 0 : 1),
  );
  for (const row of sorted) {
    let params: Record<string, unknown> = {};
    try {
      params = JSON.parse(row.params) as Record<string, unknown>;
    } catch {
      params = {};
    }
    byKey.set(row.condition_key, {
      id: row.id,
      name: row.name,
      conditionKey: row.condition_key,
      level: row.level,
      scoreDelta: row.score_delta,
      priority: row.priority,
      params,
      description: row.description,
      active: Boolean(row.active),
    });
  }
  return [...byKey.values()];
}

/**
 * 案件の新郎新婦 (active な couple) の session 作成時刻のうち、未来でないもの。
 * 停止・招待中・削除済み・担当者などの session は数えない。createdAt は ISO 文字列
 * でも ms epoch でも読めるよう正規化する。? は案件IDを1つ取る。
 */
const LOGIN_ACTIVITY_SQL = `SELECT strftime('%Y-%m-%dT%H:%M:%fZ',
      CASE WHEN typeof(ss."createdAt") IN ('integer','real') THEN ss."createdAt"/1000.0 ELSE ss."createdAt" END,
      CASE WHEN typeof(ss."createdAt") IN ('integer','real') THEN 'unixepoch' ELSE '+0 seconds' END) AS login_at
    FROM "session" ss
    JOIN couple_profiles cp ON cp.user_id=ss."userId" AND cp.case_id=?
    JOIN user_profiles up ON up.id=ss."userId" AND up.status='active' AND up.role='couple'
    WHERE julianday(CASE WHEN typeof(ss."createdAt") IN ('integer','real') THEN ss."createdAt"/1000.0 ELSE ss."createdAt" END,
      CASE WHEN typeof(ss."createdAt") IN ('integer','real') THEN 'unixepoch' ELSE '+0 seconds' END) <= julianday('now')`;

/** created_at は SQLite の `YYYY-MM-DD HH:MM:SS`（UTC）でも ISO でも読めるようにする。 */
function caseCreatedDay(createdAt: string | null): IsoDate | null {
  if (!createdAt) return null;
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(createdAt)
    ? createdAt
    : `${createdAt.replace(' ', 'T')}Z`;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : (todayInJst(date) as IsoDate);
}

export async function collectRiskInputD1(
  db: D1Database,
  caseId: string,
): Promise<{ input: RiskInput; venueId: string }> {
  const target = await db
    .prepare(
      `SELECT id,venue_id,wedding_date,archived_at,
        COALESCE((SELECT MIN(created_at) FROM case_audit WHERE case_id=wedding_cases.id AND action='case.create'),
                 updated_at) AS created_at
       FROM wedding_cases WHERE id=?`,
    )
    .bind(caseId)
    .first<{
      id: string;
      venue_id: string;
      wedding_date: string;
      archived_at: string | null;
      created_at: string | null;
    }>();
  if (!target) throw notFound('案件が見つかりません');
  const { results: taskRows } = await db
    .prepare('SELECT id,status,importance,due_date FROM case_tasks WHERE case_id=?')
    .bind(caseId)
    .all<{ id: string; status: TaskStatus; importance: Importance; due_date: string }>();
  const { results: latestSubs } = await db
    .prepare(
      `SELECT s.case_task_id,s.review_status,s.submitted_at FROM task_submissions s
       JOIN case_tasks t ON t.id=s.case_task_id WHERE t.case_id=? AND s.is_latest=1`,
    )
    .bind(caseId)
    .all<{ case_task_id: string; review_status: string; submitted_at: string }>();
  const draftOnly = new Set(
    latestSubs.filter((s) => s.review_status === 'draft').map((s) => s.case_task_id),
  );
  const activity = await db
    .prepare(
      `SELECT at AS latest FROM (
    SELECT submitted_at AS at FROM task_submissions s JOIN case_tasks t ON t.id=s.case_task_id WHERE t.case_id=?
    UNION ALL SELECT followed_at FROM follow_logs WHERE case_id=?
    UNION ALL SELECT created_at FROM communication_logs WHERE case_id=?
    UNION ALL ${LOGIN_ACTIVITY_SQL}
  ) WHERE at IS NOT NULL AND julianday(at) IS NOT NULL ORDER BY julianday(at) DESC LIMIT 1`,
    )
    .bind(caseId, caseId, caseId, caseId)
    .first<{ latest: string | null }>();
  const lastSubmitted = activity?.latest;
  return {
    venueId: target.venue_id,
    input: {
      today: todayInJst() as IsoDate,
      weddingDate: target.wedding_date.slice(0, 10) as IsoDate,
      tasks: taskRows.map((t) => ({
        id: t.id,
        status: t.status,
        importance: t.importance,
        dueDate: t.due_date.slice(0, 10) as IsoDate,
        hasOnlyDraftSubmission: draftOnly.has(t.id),
      })),
      lastActivityAt: lastSubmitted ? (todayInJst(new Date(lastSubmitted)) as IsoDate) : null,
      caseCreatedAt: caseCreatedDay(target.created_at),
    },
  };
}

export async function saveRiskSnapshotD1(
  db: D1Database,
  caseId: string,
  result: RiskResult,
): Promise<string> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const results = await db.batch([
    db
      .prepare('UPDATE risk_score_snapshots SET is_current=0 WHERE case_id=? AND is_current=1')
      .bind(caseId),
    db
      .prepare(
        'INSERT INTO risk_score_snapshots(id,case_id,risk_rule_id,score_value,score_level,reasons,is_current,calculated_at) VALUES (?,?,?,?,?,?,1,?)',
      )
      .bind(
        id,
        caseId,
        result.primaryRuleId,
        result.scoreValue,
        result.scoreLevel,
        JSON.stringify(result.reasons),
        now,
      ),
  ]);
  if (!results[1].success) throw new Error('遅れの度合いの算出結果を保存できませんでした');
  return id;
}

export async function recalculateCaseRiskD1(db: D1Database, caseId: string): Promise<RiskResult> {
  const archived = await db
    .prepare('SELECT archived_at FROM wedding_cases WHERE id=?')
    .bind(caseId)
    .first<{ archived_at: string | null }>();
  if (!archived) throw notFound('案件が見つかりません');
  if (archived.archived_at) throw notFound('アーカイブ済みの案件は遅れの度合いを算出できません');
  const { input, venueId } = await collectRiskInputD1(db, caseId);
  const rules = await loadRiskRulesD1(db, venueId);
  const result = calculateRisk(input, rules);
  await saveRiskSnapshotD1(db, caseId, result);
  return result;
}

export async function getCurrentRiskD1(
  db: D1Database,
  caseId: string,
): Promise<RiskSnapshotView | null> {
  try {
    const row = await db
      .prepare(
        'SELECT score_value,score_level,reasons,calculated_at FROM risk_score_snapshots WHERE case_id=? AND is_current=1',
      )
      .bind(caseId)
      .first<{
        score_value: number;
        score_level: RiskLevel;
        reasons: string;
        calculated_at: string;
      }>();
    if (!row) return null;
    let reasons: RiskResult['reasons'] = [];
    try {
      reasons = JSON.parse(row.reasons) as RiskResult['reasons'];
    } catch {
      reasons = [];
    }
    return {
      score_value: row.score_value,
      score_level: row.score_level,
      reasons,
      calculated_at: row.calculated_at,
      is_current: true,
    };
  } catch {
    // migration 0012 未適用の DB ではリスク無しとして扱い、案件表示自体は止めない。
    return null;
  }
}
