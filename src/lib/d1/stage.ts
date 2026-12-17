/**
 * 演出ピン（#417）の D1 版。席次（seating.ts）と同じ状態の流れと権限で、書き込みはここだけが行う。
 *
 *   - 参照: 案件に触れられる利用者（scope）
 *   - ピンの保存・提出: 新郎新婦だけ。状態が draft / returned のときだけ。案件に会場があるときだけ
 *   - 確定・差し戻し: 担当プランナーと式場管理者（system_admin は案件の担当ではないので触らない）
 *   - アーカイブ済みの案件は変更できない
 *   - 保存・提出は読み込んだときの版（version）を送り、進んでいたら 409 で断る（楽観ロック）
 *
 * 提出と確定・差し戻しは、席次と同じくアプリ内通知とチャットのシステムメッセージで相手へ届ける。
 */
import type { AppUser } from '@/lib/auth/session';
import { conflict, forbidden, unprocessable } from '@/lib/errors';
import { readJson } from '@/lib/json';
import type { StagePin, StagePinKind, StagePlan, StagePlanStatus, StagePoint } from '@/lib/stage';
import type { stagePlanReviewSchema, stagePlanSaveSchema } from '@/lib/validation';
import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { assertStaffEditable, assertVisible } from './seating';
import { announceSystemMessage } from './system-messages';

type Actor = Pick<AppUser, 'id'>;

interface PlanRow {
  status: StagePlanStatus;
  version: number;
  feedback: string | null;
  submitted_at: string | null;
}
interface PinRow {
  id: string;
  kind: StagePinKind;
  label: string;
  note: string | null;
  x: number;
  y: number;
  height_m: number | null;
  path_json: string | null;
}

const toPin = (row: PinRow): StagePin => ({
  id: row.id,
  kind: row.kind,
  label: row.label,
  note: row.note,
  x: row.x,
  y: row.y,
  heightM: row.height_m,
  path: readJson<StagePoint[] | null>(row.path_json, null),
});

const planRow = (db: D1Database, caseId: string) =>
  db
    .prepare('SELECT status, version, feedback, submitted_at FROM stage_plans WHERE case_id=?')
    .bind(caseId)
    .first<PlanRow>();

/** 案件の演出。まだ行が無い案件は、下書き・版 0・ピンなしとして返す。 */
export async function loadStagePlan(
  db: D1Database,
  user: Actor,
  caseId: string,
): Promise<StagePlan> {
  await assertVisible(db, user, caseId);
  // 版とピンを同じトランザクションで読む（間に保存が入って、新しい版と古いピンを組み合わせないように）
  const [plans, pins] = await db.batch([
    db
      .prepare('SELECT status, version, feedback, submitted_at FROM stage_plans WHERE case_id=?')
      .bind(caseId),
    db
      .prepare(
        'SELECT id, kind, label, note, x, y, height_m, path_json FROM stage_pins WHERE case_id=? ORDER BY sort_order, id',
      )
      .bind(caseId),
  ]);
  const plan = (plans.results as unknown as PlanRow[])[0];
  return {
    status: plan?.status ?? 'draft',
    version: plan?.version ?? 0,
    feedback: plan?.feedback ?? null,
    submittedAt: plan?.submitted_at ?? null,
    pins: (pins.results as unknown as PinRow[]).map(toPin),
  };
}

const CONFLICT_MESSAGE =
  'もう一人が先に演出を更新しました。最新の内容を読み込み直してから、もう一度操作してください';

/**
 * 直前の文（版と状態を条件にした更新）が1行も変えなければ、わざと失敗させて batch 全体を取り消す。
 * 確認と書き込みの間に別の保存・提出・確認が入っても、状態を巻き戻したりピンを上書きしたりしない
 * （D1 の batch は1つのトランザクションで、途中の文が失敗すると全体が戻る）。
 */
const ABORT_UNLESS_CHANGED =
  "SELECT json(CASE WHEN changes() > 0 THEN '1' ELSE 'stage-conflict' END)";

async function guardedBatch(db: D1Database, statements: D1PreparedStatement[]) {
  try {
    await db.batch(statements);
  } catch (error) {
    if (String(error).includes('malformed JSON')) throw conflict(CONFLICT_MESSAGE);
    throw error;
  }
}

/** 新郎新婦本人で、案件に会場があり、アーカイブ済みでなく、版が合っていて、編集できる状態のこと。 */
async function assertCoupleWritable(db: D1Database, user: Actor, caseId: string, version: number) {
  const head = await assertVisible(db, user, caseId);
  if (head.archived_at) throw unprocessable('アーカイブ済みの案件の演出は変更できません');
  const row = await db
    .prepare(
      'SELECT c.hall_id, EXISTS(SELECT 1 FROM couple_profiles p WHERE p.case_id=c.id AND p.user_id=?) AS couple FROM wedding_cases c WHERE c.id=?',
    )
    .bind(user.id, caseId)
    .first<{ hall_id: string | null; couple: number }>();
  if (!row?.couple) throw forbidden();
  if (!row.hall_id) throw unprocessable('会場が決まってから演出を相談できます');
  const plan = await planRow(db, caseId);
  const status = plan?.status ?? 'draft';
  if (status !== 'draft' && status !== 'returned')
    throw unprocessable('提出済みの演出は変更できません');
  if ((plan?.version ?? 0) !== version) throw conflict(CONFLICT_MESSAGE);

  return { head, plan };
}

type SaveInput = z.infer<typeof stagePlanSaveSchema>;

/**
 * ピンの保存。送ったピンで全体を置き換える（送らなかったピンは消える）。
 * 保存済みのピンは id を保つ（チャットから指せるように）。この案件に無い id は新しいピンとして扱う。
 * 戻り値は保存後の版。
 */
export async function saveStagePlan(
  db: D1Database,
  user: Actor,
  caseId: string,
  input: SaveInput,
): Promise<number> {
  const { plan } = await assertCoupleWritable(db, user, caseId, input.version);
  const existing = await db
    .prepare('SELECT id FROM stage_pins WHERE case_id=?')
    .bind(caseId)
    .all<{ id: string }>();
  const own = new Set(existing.results.map((r) => r.id));
  const now = new Date().toISOString();
  const nextVersion = (plan?.version ?? 0) + 1;
  await guardedBatch(db, [
    db
      .prepare(
        `INSERT INTO stage_plans (case_id, status, version, updated_by_user_id, created_at, updated_at)
         VALUES (?,'draft',?,?,?,?)
         ON CONFLICT(case_id) DO UPDATE SET
           status=CASE WHEN stage_plans.status='returned' THEN 'returned' ELSE 'draft' END,
           version=excluded.version, updated_by_user_id=excluded.updated_by_user_id, updated_at=excluded.updated_at
         WHERE stage_plans.version=? AND stage_plans.status IN ('draft','returned')`,
      )
      .bind(caseId, nextVersion, user.id, now, now, input.version),
    db.prepare(ABORT_UNLESS_CHANGED),
    db.prepare('DELETE FROM stage_pins WHERE case_id=?').bind(caseId),
    ...input.pins.map((pin, i) => {
      // ルートの始点をピンの位置にそろえる
      const [x, y] = pin.path ? pin.path[0] : [pin.x, pin.y];
      return db
        .prepare(
          `INSERT INTO stage_pins (id, case_id, kind, label, note, x, y, height_m, path_json, sort_order, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .bind(
          pin.id && own.has(pin.id) ? pin.id : randomUUID(),
          caseId,
          pin.kind,
          pin.label,
          pin.note,
          x,
          y,
          pin.heightM,
          pin.path ? JSON.stringify(pin.path) : null,
          i,
          now,
          now,
        );
    }),
  ]);
  return nextVersion;
}

/** 提出。ピンが1つ以上あるときだけ。提出後は確定・差し戻しまで変更できない。 */
export async function submitStagePlan(
  db: D1Database,
  user: Actor,
  caseId: string,
  version: number,
): Promise<number> {
  const { head, plan } = await assertCoupleWritable(db, user, caseId, version);
  const pins = await db
    .prepare('SELECT COUNT(*) AS n FROM stage_pins WHERE case_id=?')
    .bind(caseId)
    .first<{ n: number }>();
  if (!plan || !pins?.n) throw unprocessable('ピンを置いて保存してから提出してください');
  const now = new Date().toISOString();
  const nextVersion = plan.version + 1;
  await guardedBatch(db, [
    db
      .prepare(
        `UPDATE stage_plans SET status='submitted', submitted_at=?, version=?, updated_by_user_id=?, updated_at=?
         WHERE case_id=? AND version=? AND status IN ('draft','returned')`,
      )
      .bind(now, nextVersion, user.id, now, caseId, plan.version),
    db.prepare(ABORT_UNLESS_CHANGED),
    db
      .prepare(
        `INSERT INTO notifications (id, case_id, recipient_user_id, channel, notification_type, title, body, link_path, status, sent_at, created_at)
         VALUES (?,?,?,'in_app','info','演出が提出されました','新郎新婦から演出のピンが提出されました。案件詳細でご確認ください。',?,'sent',?,?)`,
      )
      .bind(randomUUID(), caseId, head.primary_planner_id, `/cases/${caseId}#stage`, now, now),
  ]);
  await announceSystemMessage(db, caseId, 'stage_submitted', [], user.id);
  return nextVersion;
}

type ReviewInput = z.infer<typeof stagePlanReviewSchema>;

/** 提出された演出の確定・差し戻し。結果は新郎新婦（アカウントのある方全員）へ届ける。 */
export async function reviewStagePlan(
  db: D1Database,
  user: Actor,
  caseId: string,
  input: ReviewInput,
): Promise<{ status: StagePlanStatus; version: number }> {
  await assertStaffEditable(db, user, caseId, '演出');
  const plan = await planRow(db, caseId);
  if (!plan || plan.status !== 'submitted') throw unprocessable('提出済みの演出だけ確認できます');
  // 確認した画面の版と違えば、見ていない内容を確定しないよう断る
  if (plan.version !== input.version) throw conflict(CONFLICT_MESSAGE);
  const now = new Date().toISOString();
  const nextVersion = plan.version + 1;
  const feedback = input.feedback?.trim() ? input.feedback.trim() : null;
  const approved = input.decision === 'approved';
  const couples = await db
    .prepare('SELECT user_id FROM couple_profiles WHERE case_id=? AND user_id IS NOT NULL')
    .bind(caseId)
    .all<{ user_id: string }>();
  await guardedBatch(db, [
    db
      .prepare(
        "UPDATE stage_plans SET status=?, feedback=?, version=?, updated_by_user_id=?, updated_at=? WHERE case_id=? AND version=? AND status='submitted'",
      )
      .bind(input.decision, feedback, nextVersion, user.id, now, caseId, plan.version),
    db.prepare(ABORT_UNLESS_CHANGED),
    ...couples.results.map((c) =>
      db
        .prepare(
          `INSERT INTO notifications (id, case_id, recipient_user_id, channel, notification_type, title, body, link_path, status, sent_at, created_at)
           VALUES (?,?,?,'in_app',?,?,?,'/mypage/stage','sent',?,?)`,
        )
        .bind(
          randomUUID(),
          caseId,
          c.user_id,
          approved ? 'info' : 'needs_fix',
          approved ? '演出が確定しました' : '演出の修正のお願い',
          approved
            ? feedback
              ? `演出が確定しました。プランナーから: ${feedback}`
              : '演出が確定しました。内容はマイページの演出でご確認ください。'
            : `演出の修正をお願いします。${feedback ?? ''}`,
          now,
          now,
        ),
    ),
  ]);
  await announceSystemMessage(
    db,
    caseId,
    approved ? 'stage_approved' : 'stage_returned',
    [],
    user.id,
  );
  return { status: input.decision, version: nextVersion };
}
