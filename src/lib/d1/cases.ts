import type { AppUser } from '@/lib/auth/session';
import {
  RISK_LEVEL_RANK,
  type CaseStatus,
  type ContactChannel,
  type Importance,
  type PartnerRole,
  type RiskLevel,
  type SubmissionFormat,
  type TaskStatus,
} from '@/lib/constants';
import { encryptPii, readPii } from '@/lib/crypto';
import { formatCoupleNames, sortPartnersByRole } from '@/lib/format';
import { badRequest, conflict, forbidden, notFound } from '@/lib/errors';
import { readJson } from '@/lib/json';
import { todayInJst } from '@/lib/format';
import type { CaseListItem } from '@/lib/services/cases';
import {
  phaseNameFor,
  planTasks,
  previewPlanChange,
  recalculateDueDates,
  type TemplateForAssign,
} from '@/lib/services/schedule';
import { caseMatchesKeyword } from '@/lib/case-search';
import type { casePatchSchema } from '@/lib/validation';
import type { D1Database } from '@cloudflare/workers-types';
import type { z } from 'zod';
import { getCurrentRiskD1, type RiskSnapshotView } from './risk';

// 全ての参照・更新で同じ条件を使い、ロール・所属・停止状態はDBの現在値を読む。
// system_admin は式場と職員の管理が役目なので、案件の中身には届かせない（件数は admin.ts が数える）。
export const scope = `EXISTS (SELECT 1 FROM user_profiles a WHERE a.id=? AND a.status='active' AND (
  a.venue_id=c.venue_id AND (
    a.role='admin' OR (a.role='planner' AND c.primary_planner_id=a.id AND c.archived_at IS NULL)
    OR (a.role='couple' AND c.archived_at IS NULL AND EXISTS (SELECT 1 FROM couple_profiles cp WHERE cp.case_id=c.id AND cp.user_id=a.id))
  )) )`;
interface Profile {
  partner_role: PartnerRole;
  full_name: string;
  email: string | null;
  is_primary_contact: boolean;
}
interface Task {
  id: string;
  task_template_id: string | null;
  title: string;
  due_date: string;
  due_offset_days: number | null;
  status: TaskStatus;
  importance: Importance;
  display_order: number;
  submission_format: SubmissionFormat;
  description: string | null;
  phase_name: string | null;
  /** 下書きを除く最後の提出の id。出し直しの下書き中は、差し戻した提出を指す */
  submission_id: string | null;
  /** プランナーが付けたPDF（#875）と、その表示名 */
  attachment_file_id: string | null;
  attachment_name: string | null;
}
export interface D1Case {
  id: string;
  venue_id: string;
  primary_planner_id: string;
  plan_type_id: string | null;
  case_code: string;
  wedding_date: string;
  wedding_time: string | null;
  contact_channel: ContactChannel;
  status: CaseStatus;
  guest_count: number | null;
  venue_room: string | null;
  hall_id: string | null;
  hall_name: string | null;
  notes: string | null;
  archived_at: string | null;
  version: number;
  plan_types: { id: string; name: string } | null;
  user_profiles: { id: string; display_name: string } | null;
  couple_profiles: Profile[];
  case_tasks: Task[];
  risk_score_snapshots: RiskSnapshotView[];
}
/**
 * 案件詳細から開ける提出（下書きを除く最後の提出）。普段は最新の1件を索引で引き、
 * 最新が出し直しの下書きのときだけ、その前に確認した提出を探す（is_latest=0 は索引が無い）。
 */
const shownSubmission = `COALESCE(
  (SELECT s.id FROM task_submissions s WHERE s.case_task_id=t.id AND s.is_latest=1 AND s.review_status<>'draft'),
  CASE WHEN t.status IN ('needs_fix','confirmed') THEN
    (SELECT s.id FROM task_submissions s WHERE s.case_task_id=t.id AND s.is_latest=0 AND s.review_status<>'draft' ORDER BY s.submitted_at DESC LIMIT 1)
  END)`;
export async function caseRow(db: D1Database, user: AppUser, id: string): Promise<D1Case> {
  const row = await db
    .prepare(`SELECT c.* FROM wedding_cases c WHERE c.id=? AND ${scope}`)
    .bind(id, user.id)
    .first<
      Omit<
        D1Case,
        | 'plan_types'
        | 'user_profiles'
        | 'couple_profiles'
        | 'case_tasks'
        | 'risk_score_snapshots'
        | 'hall_name'
      >
    >();
  if (!row) throw notFound();
  const [profiles, tasks, plan, planner, hall] = await Promise.all([
    db
      .prepare(
        `SELECT partner_role,full_name,email,is_primary_contact FROM couple_profiles WHERE case_id=? AND EXISTS (SELECT 1 FROM wedding_cases c WHERE c.id=case_id AND ${scope})`,
      )
      .bind(id, user.id)
      .all<Profile>(),
    db
      .prepare(
        `SELECT t.*,${shownSubmission} AS submission_id,(SELECT f.original_filename FROM storage_files f WHERE f.id=t.attachment_file_id) AS attachment_name FROM case_tasks t WHERE t.case_id=? AND EXISTS (SELECT 1 FROM wedding_cases c WHERE c.id=t.case_id AND ${scope}) ORDER BY t.due_date,t.display_order,t.id`,
      )
      .bind(id, user.id)
      .all<Task>(),
    db
      .prepare('SELECT id,name FROM plan_types WHERE id=? AND venue_id=?')
      .bind(row.plan_type_id, row.venue_id)
      .first<{ id: string; name: string }>(),
    db
      .prepare('SELECT u.id,u.name AS display_name FROM "user" u WHERE id=?')
      .bind(row.primary_planner_id)
      .first<{ id: string; display_name: string }>(),
    row.hall_id
      ? db
          .prepare('SELECT name FROM venue_halls WHERE id=? AND venue_id=?')
          .bind(row.hall_id, row.venue_id)
          .first<{ name: string }>()
      : null,
  ]);
  return {
    ...row,
    notes: user.role === 'couple' ? null : row.notes,
    couple_profiles: profiles.results.map((p) => ({
      ...p,
      full_name: readPii(p.full_name),
      email: p.email === null ? null : readPii(p.email),
      is_primary_contact: Boolean(p.is_primary_contact),
    })),
    case_tasks: tasks.results,
    plan_types: plan,
    user_profiles: planner,
    hall_name: hall?.name ?? null,
    // couple にはリスクを見せない (6-3)。staff のみに現在値を返す。
    risk_score_snapshots:
      user.role === 'couple' ? [] : await getCurrentRiskD1(db, id).then((r) => (r ? [r] : [])),
  };
}
/**
 * 案件変更画面の担当プランナーの選択肢。有効なプランナーに加え、今の担当は管理者でも入れる。
 * 入れないと選択欄の先頭のプランナーが選ばれた状態に見え、触らずに保存しても担当が付け替わる。
 */
export async function plannerChoices(db: D1Database, venueId: string, currentPlannerId: string) {
  const { results } = await db
    .prepare(
      "SELECT p.id,u.name,p.role FROM user_profiles p JOIN user u ON u.id=p.id WHERE p.venue_id=? AND ((p.role='planner' AND p.status='active') OR p.id=?) ORDER BY u.name,p.id",
    )
    .bind(venueId, currentPlannerId)
    .all<{ id: string; name: string; role: string }>();
  return results.map((p) => ({
    id: p.id,
    displayName: p.role === 'planner' ? p.name : `${p.name}（管理者）`,
  }));
}
// 新郎新婦に進行中の案件が無いとき、アーカイブ済みの紐づきがあるかだけを返す（中身は読まない）。
export async function hasArchivedCase(db: D1Database, user: AppUser) {
  return !!(await db
    .prepare(
      `SELECT 1 FROM wedding_cases c JOIN couple_profiles cp ON cp.case_id=c.id
       JOIN user_profiles a ON a.id=cp.user_id AND a.venue_id=c.venue_id
       WHERE cp.user_id=? AND a.status='active' AND a.role='couple' AND c.archived_at IS NOT NULL LIMIT 1`,
    )
    .bind(user.id)
    .first());
}
/** 挙式日を過ぎて、まだアーカイブしていない案件の数（式場管理者のダッシュボード用） */
export async function postWeddingCaseCount(db: D1Database, user: AppUser): Promise<number> {
  const row = await db
    .prepare(
      `SELECT count(*) AS n FROM wedding_cases c WHERE ${scope} AND c.archived_at IS NULL AND c.wedding_date<?`,
    )
    .bind(user.id, todayInJst())
    .first<{ n: number }>();
  return row?.n ?? 0;
}
export async function listCases(
  db: D1Database,
  user: AppUser,
  options: {
    scope?: string;
    sort?: string;
    keyword?: string | null;
    offset?: number;
    limit?: number;
  } = {},
) {
  const archived = options.scope === 'archived';
  const delayed = options.scope === 'delayed';
  const afterWedding = options.scope === 'after';
  // 挙式日を過ぎた案件は、遅れそうな案件に数えない（ダッシュボードのカードと同じ）
  const beforeWedding = delayed;
  // 担当者が停止・削除済みの進行中の案件（式場管理者の「式場の設定の残り」の件数と同じ条件）
  const orphan = options.scope === 'orphan';
  const found = await db
    .prepare(
      `SELECT c.id,c.case_code,c.wedding_date,c.status,p.name AS plan_name,
    (SELECT u.name FROM "user" u WHERE u.id=c.primary_planner_id) AS planner_name,
    (SELECT json_group_array(json_object('partnerRole',cp.partner_role,'fullName',cp.full_name)) FROM couple_profiles cp WHERE cp.case_id=c.id) AS partners_json,
    (SELECT count(*) FROM case_tasks t WHERE t.case_id=c.id) AS task_total,
    (SELECT count(*) FROM case_tasks t WHERE t.case_id=c.id AND t.status IN ('confirmed','waived')) AS task_done
    FROM wedding_cases c LEFT JOIN plan_types p ON p.id=c.plan_type_id AND p.venue_id=c.venue_id
    WHERE ${scope} AND c.archived_at IS ${archived ? 'NOT ' : ''}NULL${afterWedding ? ' AND c.wedding_date<?' : ''}${beforeWedding ? ' AND c.wedding_date>=?' : ''}${orphan ? " AND EXISTS (SELECT 1 FROM user_profiles o WHERE o.id=c.primary_planner_id AND o.status IN ('suspended','deleted'))" : ''} ORDER BY c.wedding_date,c.id LIMIT 501`,
    )
    .bind(...(afterWedding || beforeWedding ? [user.id, todayInJst()] : [user.id]))
    .all<{
      id: string;
      case_code: string;
      wedding_date: string;
      status: CaseStatus;
      plan_name: string | null;
      planner_name: string | null;
      partners_json: string;
      task_total: number;
      task_done: number;
    }>();
  // 現在リスクを一括で引く。0012 未適用の DB ではリスク無しとして一覧自体は出す。
  const riskByCase = new Map<string, RiskSnapshotView>();
  if (user.role !== 'couple' && found.results.length) {
    try {
      const { results } = await db
        .prepare(
          'SELECT case_id,score_value,score_level,reasons,calculated_at FROM risk_score_snapshots WHERE is_current=1',
        )
        .all<{
          case_id: string;
          score_value: number;
          score_level: RiskLevel;
          reasons: string;
          calculated_at: string;
        }>();
      for (const r of results) {
        const reasons = readJson<RiskSnapshotView['reasons']>(r.reasons, []);
        riskByCase.set(r.case_id, {
          score_value: r.score_value,
          score_level: r.score_level,
          reasons,
          calculated_at: r.calculated_at,
          is_current: true,
        });
      }
    } catch {
      riskByCase.clear();
    }
  }
  // 挙式日を過ぎた案件には遅れの度合いを付けない（ダッシュボードと同じ。並び替えでも先頭に来ない）
  const today = todayInJst();
  const items: CaseListItem[] = found.results
    .slice(0, 500)
    .map((row) => {
      const partners = sortPartnersByRole(
        readJson<{ partnerRole: PartnerRole; fullName: string }[]>(row.partners_json, []).map(
          (p) => ({ ...p, fullName: readPii(p.fullName) }),
        ),
      );
      const snap = row.wedding_date >= today ? riskByCase.get(row.id) : undefined;
      return {
        id: row.id,
        caseCode: row.case_code,
        weddingDate: row.wedding_date,
        status: row.status,
        planTypeName: row.plan_name ?? '未設定',
        plannerName: row.planner_name,
        coupleName: formatCoupleNames(partners),
        partners,
        total: row.task_total,
        done: row.task_done,
        risk: snap
          ? { score_value: snap.score_value, score_level: snap.score_level, reasons: snap.reasons }
          : null,
      };
    })
    .filter((r) => !delayed || (r.risk !== null && r.risk.score_level !== 'low'))
    .filter((r) =>
      caseMatchesKeyword(
        options.keyword ?? '',
        r.caseCode,
        r.partners.map((p) => p.fullName),
      ),
    );
  if (options.sort === 'risk') {
    items.sort(
      (a, b) =>
        (b.risk ? RISK_LEVEL_RANK[b.risk.score_level] : -1) -
          (a.risk ? RISK_LEVEL_RANK[a.risk.score_level] : -1) ||
        (b.risk?.score_value ?? -1) - (a.risk?.score_value ?? -1) ||
        a.weddingDate.localeCompare(b.weddingDate) ||
        a.id.localeCompare(b.id),
    );
  }
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const limit = Math.max(1, Math.min(50, Math.floor(options.limit ?? 50)));
  return {
    items: items.slice(offset, offset + limit),
    hasNext: items.length > offset + limit,
    total: items.length,
    truncated: found.results.length > 500,
  };
}
export function detailDto(row: D1Case) {
  return {
    id: row.id,
    caseCode: row.case_code,
    weddingDate: row.wedding_date,
    weddingTime: row.wedding_time,
    contactChannel: row.contact_channel,
    status: row.status,
    guestCount: row.guest_count,
    venueRoom: row.venue_room,
    notes: row.notes,
    archivedAt: row.archived_at,
    planType: row.plan_types,
    primaryPlanner: row.user_profiles,
    partners: row.couple_profiles.map((p) => ({
      partnerRole: p.partner_role,
      fullName: p.full_name,
      email: p.email,
      isPrimaryContact: p.is_primary_contact,
    })),
    taskTotal: row.case_tasks.length,
    taskDone: row.case_tasks.filter((t) => ['confirmed', 'waived'].includes(t.status)).length,
  };
}
export async function patchCase(
  db: D1Database,
  user: AppUser,
  id: string,
  input: z.infer<typeof casePatchSchema>,
) {
  if (user.role === 'couple') throw forbidden();
  const row = await caseRow(db, user, id);
  if (input.weddingTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.weddingTime))
    throw badRequest([{ field: 'weddingTime', reason: '有効な時刻を指定してください' }]);
  const admin = user.role === 'admin';
  if ((input.primaryPlannerId !== undefined || input.archived !== undefined) && !admin)
    throw forbidden();
  if (
    input.archived !== undefined &&
    Object.keys(input).some((k) => !['archived', 'confirmed'].includes(k))
  )
    throw badRequest();
  if (row.archived_at && input.archived === undefined)
    throw conflict('アーカイブ済み案件は復元してから編集してください');
  if (input.primaryPlannerId !== undefined) {
    const planner = await db
      .prepare(
        "SELECT id FROM user_profiles WHERE id=? AND venue_id=? AND role='planner' AND status='active'",
      )
      .bind(input.primaryPlannerId, row.venue_id)
      .first();
    if (!planner)
      throw badRequest([
        { field: 'primaryPlannerId', reason: '所属式場の有効なプランナーを指定してください' },
      ]);
  }
  if (input.hallId) {
    const hall = await db
      .prepare('SELECT id FROM venue_halls WHERE id=? AND venue_id=? AND active=1')
      .bind(input.hallId, row.venue_id)
      .first();
    if (!hall)
      throw badRequest([{ field: 'hallId', reason: '所属式場の利用中の会場を選んでください' }]);
  }
  const planId = input.planTypeId ?? row.plan_type_id;
  const plan = planId
    ? await db
        .prepare('SELECT templates_json FROM plan_types WHERE id=? AND venue_id=? AND active=1')
        .bind(planId, row.venue_id)
        .first<{ templates_json: string }>()
    : null;
  if (input.planTypeId !== undefined && !plan)
    throw badRequest([{ field: 'planTypeId', reason: '所属式場のプランを指定してください' }]);
  const date = input.weddingDate ?? row.wedding_date;
  const existing = row.case_tasks.map((t) => ({
    id: t.id,
    taskTemplateId: t.task_template_id,
    title: t.title,
    status: t.status,
    dueDate: t.due_date,
    dueOffsetDays: t.due_offset_days,
  }));
  const changedPlan = input.planTypeId !== undefined && planId !== row.plan_type_id;
  // プランのやること一覧は壊れていたら止める（空として読むと旧プランのやることを対応不要にしてしまう）
  const templates: TemplateForAssign[] = plan ? JSON.parse(plan.templates_json) : [];
  const changes = changedPlan
    ? previewPlanChange(date, todayInJst(), existing, templates)
    : { waived: [], added: [] };
  const waived = new Set(changes.waived.map((t) => t.id));
  const dueChanges =
    date !== row.wedding_date
      ? recalculateDueDates(
          date,
          existing.filter((t) => !waived.has(t.id)),
        )
      : [];
  if ((changedPlan || date !== row.wedding_date) && !input.confirmed)
    return {
      applied: false,
      preview: {
        weddingDate: date,
        planChanged: changedPlan,
        dueChanges,
        waived: changes.waived,
        added: changes.added,
      },
    };
  const writeRoles =
    input.primaryPlannerId !== undefined || input.archived !== undefined
      ? "'admin'"
      : "'planner','admin'";
  const args = [id, row.version, user.id, user.id];
  let references = '';
  if (input.primaryPlannerId !== undefined) {
    references +=
      " AND EXISTS (SELECT 1 FROM user_profiles target WHERE target.id=? AND target.venue_id=c.venue_id AND target.role='planner' AND target.status='active')";
    args.push(input.primaryPlannerId);
  }
  if (input.planTypeId !== undefined) {
    references +=
      ' AND EXISTS (SELECT 1 FROM plan_types target WHERE target.id=? AND target.venue_id=c.venue_id AND target.active=1)';
    args.push(input.planTypeId);
  }
  if (input.hallId) {
    references +=
      ' AND EXISTS (SELECT 1 FROM venue_halls target WHERE target.id=? AND target.venue_id=c.venue_id AND target.active=1)';
    args.push(input.hallId);
  }
  const guard = `EXISTS (SELECT 1 FROM wedding_cases c WHERE c.id=? AND c.version=? AND ${scope} AND EXISTS (SELECT 1 FROM user_profiles w WHERE w.id=? AND w.status='active' AND w.role IN (${writeRoles}))${references})`;
  const statements = [];
  const fields: Record<string, unknown> = {};
  for (const [key, col] of Object.entries({
    weddingDate: 'wedding_date',
    weddingTime: 'wedding_time',
    contactChannel: 'contact_channel',
    guestCount: 'guest_count',
    venueRoom: 'venue_room',
    notes: 'notes',
    planTypeId: 'plan_type_id',
    primaryPlannerId: 'primary_planner_id',
    hallId: 'hall_id',
  })) {
    const value = input[key as keyof typeof input];
    if (value !== undefined) fields[col] = value;
  }
  if (input.archived !== undefined) {
    fields.archived_at = input.archived ? new Date().toISOString() : null;
    fields.status = input.archived ? 'archived' : 'active';
  }
  for (const partner of ['groom', 'bride'] as const) {
    const name = partner === 'groom' ? input.groomName : input.brideName;
    if (name !== undefined)
      statements.push(
        db
          .prepare(
            `UPDATE couple_profiles SET full_name=? WHERE case_id=? AND partner_role=? AND ${guard}`,
          )
          .bind(encryptPii(name), id, partner, ...args),
      );
  }
  if (input.primaryContact !== undefined)
    statements.push(
      db
        .prepare(
          `UPDATE couple_profiles SET is_primary_contact=(partner_role=?) WHERE case_id=? AND ${guard}`,
        )
        .bind(input.primaryContact, id, ...args),
    );
  if (input.contactEmail !== undefined)
    statements.push(
      db
        .prepare(
          `UPDATE couple_profiles SET email=? WHERE case_id=? AND is_primary_contact=1 AND ${guard}`,
        )
        .bind(encryptPii(input.contactEmail), id, ...args),
    );
  for (const change of dueChanges)
    statements.push(
      db
        .prepare(
          `UPDATE case_tasks SET due_date=?,phase_name=?,version=version+1 WHERE id=? AND case_id=? AND ${guard}`,
        )
        .bind(change.to, phaseNameFor(date, change.to), change.id, id, ...args),
    );
  for (const task of changes.waived)
    statements.push(
      db
        .prepare(
          `UPDATE case_tasks SET status='waived',version=version+1 WHERE id=? AND case_id=? AND ${guard}`,
        )
        .bind(task.id, id, ...args),
    );
  const newTasks = changedPlan
    ? planTasks(
        date,
        todayInJst(),
        templates,
        existing.map((t) => t.taskTemplateId).filter((v): v is string => v !== null),
      )
    : [];
  for (const task of newTasks) {
    const template = templates.find((t) => t.taskTemplateId === task.taskTemplateId)!;
    statements.push(
      db
        .prepare(
          `INSERT INTO case_tasks(id,case_id,task_template_id,title,due_date,due_offset_days,status,importance,display_order,submission_format,phase_name,description,options,allowed_file_types,is_required) SELECT ?,?,?,?,?,?,'not_started',?,?,?,?,?,?,?,? WHERE ${guard}`,
        )
        .bind(
          crypto.randomUUID(),
          id,
          task.taskTemplateId,
          task.title,
          task.dueDate,
          template.dueOffsetDaysOverride ?? template.dueOffsetDays,
          task.importance,
          task.displayOrder,
          task.submissionFormat,
          phaseNameFor(date, task.dueDate),
          task.description,
          JSON.stringify(task.options),
          JSON.stringify(task.allowedFileTypes),
          Number(task.isRequired),
          ...args,
        ),
    );
  }
  statements.push(
    db
      .prepare(
        `INSERT INTO case_audit(case_id,actor_id,action) SELECT ?,?,'case.update' WHERE ${guard}`,
      )
      .bind(id, user.id, ...args),
  );
  statements.push(
    db
      .prepare(
        `UPDATE wedding_cases AS c SET ${Object.keys(fields)
          .map((k) => `${k}=?`)
          .concat(['version=version+1', 'updated_at=CURRENT_TIMESTAMP'])
          .join(
            ',',
          )} WHERE c.id=? AND c.version=? AND ${scope} AND EXISTS (SELECT 1 FROM user_profiles w WHERE w.id=? AND w.status='active' AND w.role IN (${writeRoles}))${references} RETURNING id`,
      )
      .bind(...(Object.values(fields) as (string | number | null)[]), ...args),
  );
  const results = await db.batch(statements);
  if (!results[results.length - 1].results.length) throw conflict();
  return {
    applied: true,
    dueChanged: dueChanges.length,
    waived: changes.waived.length,
    added: newTasks.length,
  };
}

/** 管理者によるアーカイブ・復元。patchCase の所属・現在ロール・version ガードを共有する。 */
export async function setCaseArchived(
  db: D1Database,
  user: AppUser,
  id: string,
  archived: boolean,
) {
  return patchCase(db, user, id, { archived });
}
