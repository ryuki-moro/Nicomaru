import type { AppUser } from '@/lib/auth/session';
import { bgmAnswerProblem, bgmSheetOf, parseBgmAnswer } from '@/lib/bgm-sheet';
import { linkAnswerOf, linkAnswerProblem } from '@/lib/link-answer';
import { listAnswerProblem, listSheetOf, parseListAnswer } from '@/lib/list-sheet';
import type { AllowedFileType, ReviewStatus, SubmissionFormat, TaskStatus } from '@/lib/constants';
import { LIST_PAGE_SIZE } from '@/lib/constants';
import { encryptPii, readPii } from '@/lib/crypto';
import { badRequest, conflict, forbidden, notFound, unprocessable } from '@/lib/errors';
import { readJson } from '@/lib/json';
import { phaseNameFor } from '@/lib/services/schedule';
import { MISSING_ANSWER_REASON } from '@/lib/task-display';
import {
  caseTaskCreateSchema,
  caseTaskUpdateSchema,
  reviewSubmissionSchema,
  submitTaskSchema,
} from '@/lib/validation';
import type { D1Database } from '@cloudflare/workers-types';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { scope } from './cases';
import { logCommunication } from './follow';
import { recalculateCaseRiskD1 } from './risk';
import { notifyCouples } from './couple-notices';
import { notifyPlanner } from './staff-notices';
import { announceSystemMessage } from './system-messages';

type Actor = Pick<AppUser, 'id'>;
export interface TaskRow {
  id: string;
  case_id: string;
  title: string;
  description: string | null;
  due_date: string;
  status: TaskStatus;
  submission_format: SubmissionFormat;
  options: Record<string, unknown> | null;
  allowed_file_types: AllowedFileType[];
  version: number;
  /** プランナーが付けたPDF（#875） */
  attachment_file_id: string | null;
}
type StoredTask = Omit<TaskRow, 'options' | 'allowed_file_types'> & {
  options: string | null;
  allowed_file_types: string;
};
interface Submission {
  id: string;
  case_task_id: string;
  submitted_by: string;
  submission_type: SubmissionFormat;
  text_value: string | null;
  selected_value: string | null;
  file_id: string | null;
  comment: string | null;
  review_status: ReviewStatus;
  planner_feedback: string | null;
  submitted_at: string;
  reviewed_at: string | null;
  is_latest: number;
  task_version: number;
}
function decodeTask(row: StoredTask): TaskRow {
  return {
    ...row,
    options: readJson<TaskRow['options']>(row.options, null),
    allowed_file_types: readJson<AllowedFileType[]>(row.allowed_file_types, []),
  };
}
export async function taskRole(db: D1Database, user: Actor, couple: boolean) {
  const row = await db
    .prepare("SELECT role FROM user_profiles WHERE id=? AND status='active'")
    .bind(user.id)
    .first<{ role: string }>();
  if (!row || (couple ? row.role !== 'couple' : !['planner', 'admin'].includes(row.role)))
    throw forbidden();
}
const staffRole = `EXISTS(SELECT 1 FROM user_profiles r WHERE r.id=? AND r.status='active' AND r.role IN ('planner','admin'))`;
const access = `EXISTS(SELECT 1 FROM wedding_cases c WHERE c.id=case_id AND c.archived_at IS NULL AND ${scope})`;
export async function taskRow(db: D1Database, user: Actor, id: string) {
  const row = await db
    .prepare(`SELECT * FROM case_tasks WHERE id=? AND ${access}`)
    .bind(id, user.id)
    .first<StoredTask>();
  if (!row) throw notFound();
  return decodeTask(row);
}
export async function taskList(
  db: D1Database,
  user: Actor,
  statuses: readonly string[],
  offset: number,
) {
  await taskRole(db, user, true);
  return (
    await db
      .prepare(
        `SELECT * FROM case_tasks WHERE status IN (${statuses.map(() => '?').join(',')}) AND ${access} AND EXISTS(SELECT 1 FROM user_profiles r WHERE r.id=? AND r.role='couple' AND r.status='active') ORDER BY due_date,display_order,id LIMIT ? OFFSET ?`,
      )
      .bind(...statuses, user.id, user.id, LIST_PAGE_SIZE + 1, offset)
      .all<StoredTask>()
  ).results.map(decodeTask);
}
/**
 * M02 の状態フィルタに出す件数。見える範囲は taskList と同じ条件（access・有効な couple）にそろえる。
 * 該当が無い状態はキーごと返らないので、呼び出し側で 0 として扱う。
 */
export async function taskStatusCounts(
  db: D1Database,
  user: Actor,
): Promise<Partial<Record<TaskStatus, number>>> {
  await taskRole(db, user, true);
  const rows = (
    await db
      .prepare(
        `SELECT status, COUNT(*) AS n FROM case_tasks WHERE ${access} AND EXISTS(SELECT 1 FROM user_profiles r WHERE r.id=? AND r.role='couple' AND r.status='active') GROUP BY status`,
      )
      .bind(user.id, user.id)
      .all<{ status: TaskStatus; n: number }>()
  ).results;
  return Object.fromEntries(rows.map((row) => [row.status, Number(row.n)]));
}
/** 新郎新婦は同じ案件のパートナーの下書きも読める。スタッフには draft を返さない。 */
export async function latestSubmission(db: D1Database, user: Actor, id: string) {
  await taskRow(db, user, id);
  const row = await db
    .prepare(
      `SELECT s.* FROM task_submissions s JOIN case_tasks t ON t.id=s.case_task_id WHERE s.case_task_id=? AND s.is_latest=1 AND ${access} AND (s.review_status<>'draft' OR EXISTS(SELECT 1 FROM user_profiles r WHERE r.id=? AND r.role='couple' AND r.status='active'))`,
    )
    .bind(id, user.id, user.id)
    .first<Submission>();
  return row
    ? { ...row, comment: readPii(row.comment), planner_feedback: readPii(row.planner_feedback) }
    : null;
}
/** 最後に確認（差し戻し・確認済み）された提出。出し直しの下書きが最新のあいだ、そのコメントと回答を見せるために使う。 */
export async function lastReviewedSubmission(db: D1Database, user: Actor, id: string) {
  await taskRow(db, user, id);
  const row = await db
    .prepare(
      `SELECT * FROM task_submissions WHERE case_task_id=? AND review_status IN ('needs_fix','confirmed') ORDER BY submitted_at DESC LIMIT 1`,
    )
    .bind(id)
    .first<Submission>();
  return row
    ? { ...row, comment: readPii(row.comment), planner_feedback: readPii(row.planner_feedback) }
    : null;
}
// 全文の書込みを同じtask.versionとDB現在値で囲み、最後のversion更新までbatchで原子的に行う。
function guard(task: TaskRow, user: Actor, couple: boolean) {
  return {
    sql: `EXISTS(SELECT 1 FROM case_tasks t JOIN wedding_cases c ON c.id=t.case_id JOIN user_profiles actor ON actor.id=? WHERE t.id=? AND t.version=? AND c.archived_at IS NULL AND actor.status='active' AND ${couple ? "actor.role='couple'" : "actor.role IN ('planner','admin')"} AND ${scope})`,
    args: [user.id, task.id, task.version, user.id],
  };
}
async function commit(
  db: D1Database,
  user: Actor,
  task: TaskRow,
  couple: boolean,
  statements: ReturnType<D1Database['prepare']>[],
  status?: string,
) {
  const g = guard(task, user, couple);
  statements.push(
    db
      .prepare(`UPDATE wedding_cases SET version=version+1 WHERE id=? AND ${g.sql}`)
      .bind(task.case_id, ...g.args),
  );
  statements.push(
    db
      .prepare(
        `UPDATE case_tasks SET version=version+1${status ? ',status=?,confirmed_by=?,confirmed_at=?' : ''} WHERE id=? AND ${g.sql}`,
      )
      .bind(
        ...(status
          ? [
              status,
              status === 'confirmed' ? user.id : null,
              status === 'confirmed' ? new Date().toISOString() : null,
            ]
          : []),
        task.id,
        ...g.args,
      ),
  );
  const results = await db.batch(statements);
  if (!results.at(-1)?.meta.changes)
    throw conflict('やることの内容が更新されました。開き直してください');
}
/** 提出・確認で状態が変わったあとに遅れの度合いを計算し直す。失敗しても提出・確認は取り消さない。 */
const recalculateRisk = (db: D1Database, caseId: string) =>
  recalculateCaseRiskD1(db, caseId).catch(() => console.warn('[risk] 再計算できませんでした'));
export async function submitTask(
  db: D1Database,
  user: Actor,
  id: string,
  raw: z.input<typeof submitTaskSchema>,
) {
  await taskRole(db, user, true);
  const input = submitTaskSchema.safeParse(raw);
  if (!input.success)
    throw badRequest(
      input.error.issues.map((i) => ({ field: i.path.join('.'), reason: i.message })),
    );
  const body = input.data,
    task = await taskRow(db, user, id);
  if (task.status === 'waived') throw unprocessable('このやることは対応不要です');
  if (body.submissionType !== task.submission_format) throw conflict('提出形式が更新されています');
  if (body.draft && task.submission_format === 'none')
    throw badRequest([{ field: 'draft', reason: '確認のみのやることは一時保存できません' }]);
  const text = task.submission_format === 'text' ? body.textValue?.trim() || null : null;
  const selected = task.submission_format === 'select' ? body.selectedValue?.trim() || null : null;
  const file = task.submission_format === 'file' ? (body.fileId ?? null) : null;
  if (
    !body.draft &&
    task.submission_format !== 'none' &&
    ((task.submission_format === 'text' && !text) ||
      (task.submission_format === 'select' && !selected) ||
      (task.submission_format === 'file' && !file))
  )
    throw badRequest([
      {
        field:
          task.submission_format === 'text'
            ? 'textValue'
            : task.submission_format === 'select'
              ? 'selectedValue'
              : 'fileId',
        reason: MISSING_ANSWER_REASON[task.submission_format],
      },
    ]);
  // BGMシート（options.bgmSheet）付きのやることは、プランの曲数上限などをサーバーでも確かめる
  const bgmSheet = text && !body.draft ? bgmSheetOf(task.options) : null;
  if (bgmSheet) {
    const answer = parseBgmAnswer(text, bgmSheet);
    const problem = answer
      ? bgmAnswerProblem(answer, bgmSheet)
      : 'シーンごとの曲を選び直してください';
    if (problem) throw badRequest([{ field: 'textValue', reason: problem }]);
  }
  // リスト入力シート（options.listSheet）付きのやることは、必須項目や件数上限をサーバーでも確かめる
  const listSheet = text && !body.draft ? listSheetOf(task.options) : null;
  if (listSheet) {
    const rows = parseListAnswer(text, listSheet);
    const problem = rows ? listAnswerProblem(rows, listSheet) : '一覧の項目を入力し直してください';
    if (problem) throw badRequest([{ field: 'textValue', reason: problem }]);
  }
  // 共有リンクで受け取るやること（options.linkAnswer）は、URLの形かをサーバーでも確かめる
  if (text && !body.draft && linkAnswerOf(task.options)) {
    const problem = linkAnswerProblem(text);
    if (problem) throw badRequest([{ field: 'textValue', reason: problem }]);
  }
  if (
    selected &&
    (!Array.isArray(task.options?.choices) || !task.options.choices.includes(selected))
  )
    throw badRequest([{ field: 'selectedValue', reason: '選択肢から選んでください' }]);
  if (
    file &&
    !(await db
      // プランナーがやることに付けたPDF（#875）は提出物にしない
      .prepare(
        "SELECT id FROM storage_files WHERE id=? AND case_id=? AND task_id=? AND EXISTS(SELECT 1 FROM user_profiles u WHERE u.id=storage_files.uploaded_by AND u.role='couple')",
      )
      .bind(file, task.case_id, task.id)
      .first())
  )
    throw badRequest([{ field: 'fileId', reason: '添付ファイルを確認できません' }]);
  const latest = await db
    .prepare('SELECT * FROM task_submissions WHERE case_task_id=? AND is_latest=1')
    .bind(id)
    .first<Submission>();
  // 開いた後にパートナーが保存・提出していたら、入力中の内容を上書きせず知らせる
  if (body.baseSubmittedAt !== undefined && (latest?.submitted_at ?? null) !== body.baseSubmittedAt)
    throw conflict('パートナーが先に保存・提出しました。内容を確認して、開き直してください');
  if (
    body.baseReviewStatus !== undefined &&
    (latest?.review_status ?? null) !== body.baseReviewStatus
  )
    throw conflict(
      'プランナーの確認が済みました。入力中の内容を控えてから、開き直して結果をご確認ください',
    );
  if (body.draft && latest?.review_status === 'submitted')
    throw unprocessable('提出済みの内容は一時保存に戻せません');
  const overwrite = latest && ['draft', 'submitted'].includes(latest.review_status);
  const submissionId = overwrite ? latest.id : randomUUID();
  const status = body.draft ? 'draft' : 'submitted',
    g = guard(task, user, true);
  const statements = [];
  if (!overwrite && latest)
    statements.push(
      db
        .prepare(`UPDATE task_submissions SET is_latest=0 WHERE id=? AND ${g.sql}`)
        .bind(latest.id, ...g.args),
    );
  const submittedAt = new Date().toISOString();
  const values = [
    user.id,
    task.submission_format,
    encryptPii(text),
    selected,
    file,
    encryptPii(body.comment?.trim() || null),
    status,
    submittedAt,
  ];
  if (overwrite)
    statements.push(
      db
        .prepare(
          `UPDATE task_submissions SET submitted_by=?,submission_type=?,text_value=?,selected_value=?,file_id=?,comment=?,review_status=?,submitted_at=? WHERE id=? AND ${g.sql}`,
        )
        .bind(...values, submissionId, ...g.args),
    );
  else
    statements.push(
      db
        .prepare(
          `INSERT INTO task_submissions(id,case_task_id,submitted_by,submission_type,text_value,selected_value,file_id,comment,review_status,submitted_at,is_latest) SELECT ?,?,?,?,?,?,?,?,?,?,1 WHERE ${g.sql}`,
        )
        .bind(submissionId, id, ...values, ...g.args),
    );
  statements.push(
    db
      .prepare(`INSERT INTO case_audit(case_id,actor_id,action) SELECT ?,?,? WHERE ${g.sql}`)
      .bind(task.case_id, user.id, body.draft ? 'task_draft' : 'task_submit', ...g.args),
  );
  await commit(db, user, task, true, statements, body.draft ? undefined : 'submitted');
  if (!body.draft) {
    await logCommunication(db, user, task.case_id, {
      channel: 'in_app',
      direction: 'inbound',
      summary: 'やることを提出しました',
    }).catch(() => console.warn('[communication] 記録を保存できませんでした'));
    await announceSystemMessage(
      db,
      task.case_id,
      'task_submitted',
      [{ type: 'task', id }],
      user.id,
    );
    await notifyPlanner(
      db,
      task.case_id,
      user.id,
      'task_submitted',
      `/submissions/${submissionId}`,
      {
        taskName: task.title,
      },
    );
    await recalculateRisk(db, task.case_id);
  }
  // 上書きで外れた添付。呼び出し側が removeReplacedFile へ渡して消す（#745）
  const replacedFileId = overwrite && latest.file_id !== file ? latest.file_id : null;
  return { id: submissionId, reviewStatus: status, submittedAt, replacedFileId };
}
export async function submissionRow(db: D1Database, user: Actor, id: string) {
  await taskRole(db, user, false);
  const row = await db
    .prepare(
      `SELECT s.*,t.version AS task_version FROM task_submissions s JOIN case_tasks t ON t.id=s.case_task_id WHERE s.id=? AND s.review_status<>'draft' AND ${access} AND ${staffRole}`,
    )
    .bind(id, user.id, user.id)
    .first<Submission>();
  if (!row) throw notFound();
  const task = await taskRow(db, user, row.case_task_id);
  const c = await db
    .prepare('SELECT id,case_code,wedding_date FROM wedding_cases WHERE id=?')
    .bind(task.case_id)
    .first<{ id: string; case_code: string; wedding_date: string }>();
  // 再提出なら、直前に差し戻したときのコメント・日時・書いた人を添える（#779）
  const previousReturn = await db
    .prepare(
      `SELECT s.planner_feedback,s.reviewed_at,u.name AS reviewer_name FROM task_submissions s LEFT JOIN "user" u ON u.id=s.reviewed_by WHERE s.case_task_id=? AND s.review_status='needs_fix' AND s.submitted_at<? ORDER BY s.submitted_at DESC LIMIT 1`,
    )
    .bind(row.case_task_id, row.submitted_at)
    .first<{
      planner_feedback: string | null;
      reviewed_at: string;
      reviewer_name: string | null;
    }>();
  return {
    ...row,
    comment: readPii(row.comment),
    planner_feedback: readPii(row.planner_feedback),
    previous_return: previousReturn
      ? { ...previousReturn, planner_feedback: readPii(previousReturn.planner_feedback) }
      : null,
    content_json: null,
    case_tasks: { ...task, wedding_cases: c! },
    storage_files: row.file_id
      ? await db
          .prepare('SELECT * FROM storage_files WHERE id=? AND case_id=?')
          .bind(row.file_id, task.case_id)
          .first<{
            id: string;
            object_path: string;
            original_filename: string;
            mime_type: string;
            file_size_bytes: number;
          }>()
          .then((f) => (f ? { ...f, bucket: 'case-files' } : null))
      : null,
  };
}
export async function reviewSubmission(
  db: D1Database,
  user: Actor,
  id: string,
  raw: z.input<typeof reviewSubmissionSchema>,
) {
  await taskRole(db, user, false);
  const parsed = reviewSubmissionSchema.safeParse(raw);
  if (!parsed.success)
    throw badRequest(
      parsed.error.issues.map((i) => ({ field: i.path.join('.'), reason: i.message })),
    );
  const input = parsed.data,
    row = await submissionRow(db, user, id),
    task = row.case_tasks;
  if (row.task_version !== task.version || !row.is_latest || row.review_status !== 'submitted')
    throw conflict('この提出は確認できる状態ではありません');
  // 画面を開いた後に新郎新婦が出し直していたら、見ていない内容を確定させない
  if (row.submitted_at !== input.baseSubmittedAt)
    throw conflict('提出内容が変わりました。画面を開き直して、新しい内容をご確認ください');
  if (task.status === 'waived') throw unprocessable('このやることは対応不要です');
  const g = guard(task, user, false);
  const now = new Date().toISOString();
  const approved = input.decision === 'confirmed';
  const comment = input.comment?.trim();
  const couples = await db
    .prepare('SELECT user_id FROM couple_profiles WHERE case_id=? AND user_id IS NOT NULL')
    .bind(task.case_id)
    .all<{ user_id: string }>();
  await commit(
    db,
    user,
    task,
    false,
    [
      db
        .prepare(
          `UPDATE task_submissions SET review_status=?,planner_feedback=?,reviewed_by=?,reviewed_at=? WHERE id=? AND is_latest=1 AND review_status='submitted' AND ${g.sql}`,
        )
        .bind(input.decision, encryptPii(input.comment ?? null), user.id, now, id, ...g.args),
      ...couples.results.map((c) =>
        db
          .prepare(
            `INSERT INTO notifications (id, case_id, recipient_user_id, channel, notification_type, title, body, link_path, status, sent_at, created_at)
             SELECT ?,?,?,'in_app',?,?,?,?,'sent',?,? WHERE ${g.sql}`,
          )
          .bind(
            randomUUID(),
            task.case_id,
            c.user_id,
            approved ? 'info' : 'needs_fix',
            approved ? `「${task.title}」を確認しました` : `「${task.title}」の修正のお願い`,
            approved
              ? comment
                ? `「${task.title}」を確認しました。プランナーから: ${comment}`
                : `「${task.title}」を確認しました。ありがとうございます。`
              : `「${task.title}」の修正をお願いします。${comment ?? ''}`,
            `/mypage/tasks/${task.id}`,
            now,
            now,
            ...g.args,
          ),
      ),
      db
        .prepare(`INSERT INTO case_audit(case_id,actor_id,action) SELECT ?,?,? WHERE ${g.sql}`)
        .bind(task.case_id, user.id, 'task_' + input.decision, ...g.args),
    ],
    input.decision,
  );
  await logCommunication(db, user, task.case_id, {
    channel: 'in_app',
    direction: 'outbound',
    summary: input.decision === 'confirmed' ? '提出物を確認しました' : '提出物の修正を依頼しました',
  }).catch(() => console.warn('[communication] 記録を保存できませんでした'));
  await announceSystemMessage(
    db,
    task.case_id,
    input.decision === 'confirmed' ? 'task_approved' : 'task_returned',
    [{ type: 'task', id: task.id }],
    user.id,
  );
  await recalculateRisk(db, task.case_id);
  return { id, caseId: task.case_id, caseTaskId: task.id, reviewStatus: input.decision };
}
/** D02 確認待ち一覧。急ぐものから確認できるよう、宿題の期限が近い順（同じ期限は提出の早い順）に返す。 */
export async function pendingSubmissions(
  db: D1Database,
  user: Actor,
  offset: number,
  caseId?: string,
) {
  await taskRole(db, user, false);
  const where = `s.review_status='submitted' AND s.is_latest=1 AND t.status<>'waived' AND ${access}${caseId ? ' AND t.case_id=?' : ''}`;
  const args = caseId ? [user.id, caseId] : [user.id];
  const total = await db
    .prepare(
      `SELECT COUNT(*) n FROM task_submissions s JOIN case_tasks t ON t.id=s.case_task_id WHERE ${where}`,
    )
    .bind(...args)
    .first<{ n: number }>();
  // resubmitted: 同じやることに「不備あり」で差し戻した前回の提出がある（＝再提出）。一覧で例外として示す（#344）
  const ids = await db
    .prepare(
      `SELECT s.id,EXISTS(SELECT 1 FROM task_submissions p WHERE p.case_task_id=s.case_task_id AND p.id<>s.id AND p.review_status='needs_fix') AS resubmitted FROM task_submissions s JOIN case_tasks t ON t.id=s.case_task_id WHERE ${where} ORDER BY t.due_date,s.submitted_at,s.id LIMIT ? OFFSET ?`,
    )
    .bind(...args, LIST_PAGE_SIZE, offset)
    .all<{ id: string; resubmitted: number }>();
  return {
    data: await Promise.all(
      ids.results.map(async (r) => ({
        ...(await submissionRow(db, user, r.id)),
        resubmitted: r.resubmitted === 1,
      })),
    ),
    count: total!.n,
    error: null,
  };
}
export async function coupleNames(db: D1Database, user: Actor, caseIds: string[]) {
  if (!caseIds.length) return [];
  return (
    await db
      .prepare(
        `SELECT cp.* FROM couple_profiles cp JOIN wedding_cases c ON c.id=cp.case_id WHERE c.id IN (${caseIds.map(() => '?').join(',')}) AND ${scope}`,
      )
      .bind(...caseIds, user.id)
      .all<{
        case_id: string;
        partner_role: string;
        full_name: string;
        is_primary_contact: boolean;
      }>()
  ).results;
}
export async function addTask(
  db: D1Database,
  user: Actor,
  caseId: string,
  input: z.infer<typeof caseTaskCreateSchema>,
  /** チャットのメッセージから作るときの元メッセージ */
  sourceMessageId: string | null = null,
) {
  await taskRole(db, user, false);
  const c = await db
    .prepare(
      `SELECT c.wedding_date FROM wedding_cases c WHERE c.id=? AND c.archived_at IS NULL AND ${scope}`,
    )
    .bind(caseId, user.id)
    .first<{ wedding_date: string }>();
  if (!c) throw notFound();
  const id = randomUUID();
  const result = await db
    .prepare(
      `INSERT INTO case_tasks(id,case_id,title,description,submission_format,allowed_file_types,options,is_required,importance,due_date,phase_name,display_order,source_message_id) SELECT ?,?,?,?,?,?,?,?,?,?,?,COALESCE((SELECT MAX(display_order)+1 FROM case_tasks WHERE case_id=?),0),? WHERE EXISTS(SELECT 1 FROM wedding_cases c WHERE c.id=? AND c.archived_at IS NULL AND ${scope} AND EXISTS(SELECT 1 FROM user_profiles WHERE id=? AND status='active' AND role IN ('planner','admin'))) AND (? IS NULL OR EXISTS(SELECT 1 FROM case_messages m WHERE m.id=? AND m.case_id=? AND m.kind='user' AND m.deleted_at IS NULL))`,
    )
    .bind(
      id,
      caseId,
      input.title,
      input.description ?? null,
      input.submissionFormat,
      JSON.stringify(input.allowedFileTypes),
      JSON.stringify(input.options ?? null),
      Number(input.isRequired),
      input.importance,
      input.dueDate,
      phaseNameFor(c.wedding_date, input.dueDate),
      caseId,
      sourceMessageId,
      caseId,
      user.id,
      user.id,
      sourceMessageId,
      sourceMessageId,
      caseId,
    )
    .run();
  if (!result.meta.changes) throw notFound();
  await notifyCouples(db, caseId, 'task_added', `/mypage/tasks/${id}`, { taskName: input.title });
  return {
    id,
    displayOrder: (await db
      .prepare('SELECT display_order FROM case_tasks WHERE id=?')
      .bind(id)
      .first<{ display_order: number }>())!.display_order,
  };
}
export async function updateTask(
  db: D1Database,
  user: Actor,
  caseId: string,
  id: string,
  input: z.infer<typeof caseTaskUpdateSchema>,
) {
  await taskRole(db, user, false);
  const task = await taskRow(db, user, id);
  if (task.case_id !== caseId) throw notFound();
  if (!Object.keys(input).length)
    throw badRequest([{ field: '_', reason: '変更する項目がありません' }]);
  if (input.waived !== undefined && !['not_started', 'waived'].includes(task.status))
    throw unprocessable('提出済みのやることは対応不要に変更できません');
  const g = guard(task, user, false),
    columns: string[] = [],
    values: (string | null)[] = [];
  for (const [key, value] of Object.entries({
    title: input.title,
    description: input.description,
    due_date: input.dueDate,
  }))
    if (value !== undefined) {
      columns.push(`${key}=?`);
      values.push(value);
    }
  if (input.dueDate) {
    const c = await db
      .prepare('SELECT wedding_date FROM wedding_cases WHERE id=?')
      .bind(caseId)
      .first<{ wedding_date: string }>();
    columns.push('phase_name=?');
    values.push(phaseNameFor(c!.wedding_date, input.dueDate));
  }
  if (input.waived !== undefined) {
    columns.push('status=?');
    values.push(input.waived ? 'waived' : 'not_started');
  }
  await commit(db, user, task, false, [
    db
      .prepare(`UPDATE case_tasks SET ${columns.join(',')} WHERE id=? AND ${g.sql}`)
      .bind(...values, id, ...g.args),
  ]);
}
