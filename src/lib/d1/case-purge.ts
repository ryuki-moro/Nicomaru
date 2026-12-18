/**
 * 案件終了後の自動削除・匿名化の D1 版 (6-11 / 6-12)。
 * archived_at から180日を超えた案件の個人情報・提出ファイルを消し、
 * 案件行そのものは実績として残す。ファイル実体は R2 から消す。
 */
import type { D1Database, R2Bucket } from '@cloudflare/workers-types';

import { CASE_RETENTION_DAYS } from '@/lib/constants';
import { encryptPii } from '@/lib/crypto';
import { BatchFailure, type BatchOutcome } from './batches';

const PAGE_SIZE = 200;
const MAX_FAILURE_DETAILS = 20;
/** 空にできない列の自由記述を置き換える文言 */
const REDACTED = '（削除済み）';

export async function purgeCasesD1(db: D1Database, files?: R2Bucket | null): Promise<BatchOutcome> {
  const cutoff = new Date(Date.now() - CASE_RETENTION_DAYS * 86_400_000).toISOString();
  let purged = 0;
  let filesRemoved = 0;
  let failedCount = 0;
  let targetScanFailed = false;
  const failures: { caseId: string; stage: string }[] = [];

  async function purgeCase(caseId: string) {
    // ---- 提出・準備シート: storage_files と ai_jobs を外部キーで参照しているので、それらより先に消す
    await db
      .prepare(
        'DELETE FROM task_submissions WHERE case_task_id IN (SELECT id FROM case_tasks WHERE case_id=?)',
      )
      .bind(caseId)
      .run();
    await db.prepare('DELETE FROM meeting_sheets WHERE case_id=?').bind(caseId).run();
    // やることに付けたPDF（#875）も storage_files を参照しているので先に外す
    await db
      .prepare('UPDATE case_tasks SET attachment_file_id=NULL WHERE case_id=?')
      .bind(caseId)
      .run();
    // ---- 提出ファイル: R2 実体 → メタの順に消す (片方だけ消えた状態で止めない)
    for (;;) {
      const { results } = await db
        .prepare('SELECT id,object_path FROM storage_files WHERE case_id=? ORDER BY id LIMIT ?')
        .bind(caseId, PAGE_SIZE)
        .all<{ id: string; object_path: string }>();
      if (!results.length) break;
      for (const file of results) {
        if (files) {
          await files.delete(file.object_path);
          filesRemoved += 1;
        }
        await db.prepare('DELETE FROM storage_files WHERE id=?').bind(file.id).run();
      }
    }
    // ---- ゲスト・演出ピン・通知・AI (案件に紐づくもの)
    // 参照は case_id を持たないため、メッセージより先にたどって消す
    await db
      .prepare(
        'DELETE FROM case_message_refs WHERE message_id IN (SELECT id FROM case_messages WHERE case_id=?)',
      )
      .bind(caseId)
      .run();
    await db
      .prepare(
        'DELETE FROM ai_messages WHERE conversation_id IN (SELECT id FROM ai_conversations WHERE case_id=?)',
      )
      .bind(caseId)
      .run();
    for (const table of [
      'ai_conversations',
      'case_guests',
      'case_guest_forms',
      'case_guest_tags',
      'stage_pins',
      'meeting_notes',
      'ai_jobs',
      'follow_logs',
      'communication_logs',
      'case_messages',
      'case_message_reads',
      'notifications',
    ]) {
      await db.prepare(`DELETE FROM ${table} WHERE case_id=?`).bind(caseId).run();
    }
    // ---- 匿名化 (行は残す)
    await db
      .prepare('UPDATE couple_profiles SET full_name=?,email=NULL WHERE case_id=?')
      .bind(encryptPii(REDACTED), caseId)
      .run();
    await db
      .prepare('UPDATE case_invitations SET recipient_email_hash=NULL WHERE case_id=?')
      .bind(caseId)
      .run();
    // 演出・席次は提出・確定の状態だけを実績として残す
    for (const table of ['stage_plans', 'seating_charts']) {
      await db.prepare(`UPDATE ${table} SET feedback=NULL WHERE case_id=?`).bind(caseId).run();
    }
    await db.prepare('UPDATE wedding_cases SET notes=NULL WHERE id=?').bind(caseId).run();
    // 雛形から作ったやることも職員が書き換えられるので、雛形かどうかで分けない
    await db
      .prepare('UPDATE case_tasks SET title=?,description=NULL,options=NULL WHERE case_id=?')
      .bind(REDACTED, caseId)
      .run();
    await db
      .prepare('UPDATE seating_layouts SET name=? WHERE case_id=?')
      .bind(REDACTED, caseId)
      .run();
    await db
      .prepare(
        'UPDATE seating_tables SET name=? WHERE layout_id IN (SELECT id FROM seating_layouts WHERE case_id=?)',
      )
      .bind(REDACTED, caseId)
      .run();
  }

  try {
    // 案件行は消さないためページングが進まない。対象 id を先に全件引いてから処理する。
    const { results: targets } = await db
      .prepare(
        'SELECT id FROM wedding_cases WHERE archived_at IS NOT NULL AND archived_at<? ORDER BY id',
      )
      .bind(cutoff)
      .all<{ id: string }>();
    for (const target of targets) {
      try {
        // 対象を調べたあとに復元された案件は消さない (消すと戻せない)
        const stillDue = await db
          .prepare('SELECT 1 FROM wedding_cases WHERE id=? AND archived_at<?')
          .bind(target.id, cutoff)
          .first();
        if (!stillDue) continue;
        await purgeCase(target.id);
        purged += 1;
      } catch {
        failedCount += 1;
        if (failures.length < MAX_FAILURE_DETAILS)
          failures.push({ caseId: target.id, stage: 'purge' });
      }
    }
  } catch {
    targetScanFailed = true;
  }

  // ---- AI 保持期間 (案件と独立: 入出力30日 / 行90日)
  let aiPayloadsCleared = 0;
  let aiRowsDeleted = 0;
  let aiRetentionSucceeded = true;
  try {
    const payloadCutoff = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const rowCutoff = new Date(Date.now() - 90 * 86_400_000).toISOString();
    const cleared = await db
      .prepare(
        'UPDATE ai_jobs SET input_ref=?,output=NULL,reviewed_output=NULL WHERE created_at<? AND (output IS NOT NULL OR reviewed_output IS NOT NULL)',
      )
      .bind(encryptPii('{}'), payloadCutoff)
      .run();
    aiPayloadsCleared = cleared.meta.changes ?? 0;
    // 準備シートは残すので、消すジョブへの参照（外部キー）だけを外す
    const [, deleted] = await db.batch([
      db
        .prepare(
          'UPDATE meeting_sheets SET ai_draft_job_id=NULL WHERE ai_draft_job_id IN (SELECT id FROM ai_jobs WHERE created_at<?)',
        )
        .bind(rowCutoff),
      db.prepare('DELETE FROM ai_jobs WHERE created_at<?').bind(rowCutoff),
    ]);
    aiRowsDeleted = deleted.meta.changes ?? 0;
  } catch {
    aiRetentionSucceeded = false;
  }

  const outcome: BatchOutcome = {
    targetCount: purged,
    detail: {
      filesRemoved,
      retentionDays: CASE_RETENTION_DAYS,
      aiPayloadsCleared,
      aiRowsDeleted,
      failedCount,
      failures,
      targetScanFailed,
      aiRetentionSucceeded,
      filesBucketAvailable: Boolean(files),
    },
  };
  if (failedCount || targetScanFailed || !aiRetentionSucceeded) {
    throw new BatchFailure(
      '削除バッチの一部処理に失敗しました。実行記録のdetailを確認してください',
      outcome,
    );
  }
  return outcome;
}
