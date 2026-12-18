import type { AppUser } from '@/lib/auth/session';
import { INPUT_LIMITS } from '@/lib/constants';
import { conflict, notFound, unprocessable } from '@/lib/errors';
import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import { randomUUID } from 'node:crypto';
import { scope } from './cases';
import { taskRole, taskRow } from './tasks';

export async function uploadFile(
  db: D1Database,
  bucket: R2Bucket,
  user: AppUser,
  taskId: string,
  file: File,
  bytes: ArrayBuffer,
) {
  await taskRole(db, user, true);
  const task = await taskRow(db, user, taskId),
    id = randomUUID();
  // D1で容量を原子的に予約し、R2書込み失敗時は予約を戻す。
  const result = await db
    .prepare(
      `INSERT INTO storage_files(id,case_id,task_id,uploaded_by,object_path,original_filename,mime_type,file_size_bytes)
    SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM case_tasks t JOIN wedding_cases c ON c.id=t.case_id JOIN user_profiles a ON a.id=? WHERE t.id=? AND t.version=? AND t.status<>'waived' AND t.submission_format='file' AND c.archived_at IS NULL AND a.status='active' AND a.role='couple' AND ${scope})
    AND COALESCE((SELECT SUM(file_size_bytes) FROM storage_files WHERE case_id=?),0)+?<=?`,
    )
    .bind(
      id,
      task.case_id,
      taskId,
      user.id,
      id,
      file.name.slice(0, 255),
      file.type,
      file.size,
      user.id,
      taskId,
      task.version,
      user.id,
      task.case_id,
      file.size,
      INPUT_LIMITS.caseTotalFileBytes,
    )
    .run();
  if (!result.meta.changes)
    throw unprocessable('ファイル容量の上限またはやることの状態を確認してください');
  try {
    await bucket.put(id, bytes);
  } catch (error) {
    await db.prepare('DELETE FROM storage_files WHERE id=?').bind(id).run();
    throw error;
  }
  return { fileId: id, originalFilename: file.name, sizeBytes: file.size };
}

/**
 * 差し替えで外れた添付を消す。過去の提出がまだ参照しているものは残す。
 * R2 の削除は巻き戻せないため、提出が確定し、参照が無いことを確かめて行を消せたときだけ実体を消す。
 */
export async function removeReplacedFile(db: D1Database, bucket: R2Bucket, fileId: string) {
  const removed = await db
    .prepare(
      'DELETE FROM storage_files WHERE id=? AND NOT EXISTS(SELECT 1 FROM task_submissions WHERE file_id=storage_files.id) RETURNING object_path',
    )
    .bind(fileId)
    .first<{ object_path: string }>();
  if (removed) await bucket.delete(removed.object_path);
}

export async function downloadFile(
  db: D1Database,
  bucket: R2Bucket,
  user: AppUser,
  id: string,
  raw: boolean,
) {
  const file = await db
    .prepare(
      `SELECT f.* FROM storage_files f JOIN wedding_cases c ON c.id=f.case_id WHERE f.id=? AND c.archived_at IS NULL AND ${scope}
    AND (f.uploaded_by=? OR EXISTS(SELECT 1 FROM task_submissions s WHERE s.file_id=f.id AND s.review_status<>'draft')
      OR EXISTS(SELECT 1 FROM case_tasks t WHERE t.attachment_file_id=f.id))`,
    )
    .bind(id, user.id, user.id)
    .first<{ id: string; object_path: string; original_filename: string; mime_type: string }>();
  if (!file) throw notFound();
  if (!raw)
    return Response.json({
      url: `/api/files/${id}/download?raw=1`,
      fileName: file.original_filename,
      expiresIn: 0,
    });
  const object = await bucket.get(file.object_path);
  if (!object) throw notFound();
  // URL自体を権限にせず、ダウンロードのたびにセッションとDB所属を再検査する。
  return new Response(await object.arrayBuffer(), {
    headers: {
      'content-type': 'application/octet-stream',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.original_filename)}`,
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    },
  });
}

/** やることに付けるPDF（#875）。拡張子・MIME・先頭のバイトがそろったものだけを受ける。 */
export function isPdf(file: File, bytes: ArrayBuffer) {
  return (
    /\.pdf$/i.test(file.name) &&
    file.type === 'application/pdf' &&
    new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-'
  );
}

const staffRole = `EXISTS(SELECT 1 FROM user_profiles r WHERE r.id=? AND r.status='active' AND r.role IN ('planner','admin'))`;

/** 担当のやることか（案件 id との組み合わせも）を確かめて返す。外は 404、新郎新婦は 403。 */
async function staffTask(db: D1Database, user: AppUser, caseId: string, taskId: string) {
  await taskRole(db, user, false);
  const task = await taskRow(db, user, taskId);
  if (task.case_id !== caseId) throw notFound();
  return task;
}

/**
 * プランナーがやることにPDFを付ける・差し替える。
 * やることの version は上げない（新郎新婦が入力中の提出を競合させないため）。
 */
export async function attachTaskPdf(
  db: D1Database,
  bucket: R2Bucket,
  user: AppUser,
  caseId: string,
  taskId: string,
  file: File,
  bytes: ArrayBuffer,
) {
  const task = await staffTask(db, user, caseId, taskId),
    previous = task.attachment_file_id,
    id = randomUUID();
  const result = await db
    .prepare(
      `INSERT INTO storage_files(id,case_id,task_id,uploaded_by,object_path,original_filename,mime_type,file_size_bytes)
    SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM case_tasks t JOIN wedding_cases c ON c.id=t.case_id WHERE t.id=? AND c.archived_at IS NULL AND ${scope} AND ${staffRole})
    AND COALESCE((SELECT SUM(file_size_bytes) FROM storage_files WHERE case_id=?),0)+?<=?`,
    )
    .bind(
      id,
      task.case_id,
      taskId,
      user.id,
      id,
      file.name.slice(0, 255),
      file.type,
      file.size,
      taskId,
      user.id,
      user.id,
      task.case_id,
      file.size,
      INPUT_LIMITS.caseTotalFileBytes,
    )
    .run();
  if (!result.meta.changes) throw unprocessable('案件のファイル容量の上限を確認してください');
  try {
    await bucket.put(id, bytes);
  } catch (error) {
    await db.prepare('DELETE FROM storage_files WHERE id=?').bind(id).run();
    throw error;
  }
  // 読んだあとに別の人が付け替えていたら、こちらを取り消す
  const updated = await db
    .prepare('UPDATE case_tasks SET attachment_file_id=? WHERE id=? AND attachment_file_id IS ?')
    .bind(id, taskId, previous)
    .run();
  if (!updated.meta.changes) {
    await removeReplacedFile(db, bucket, id);
    throw conflict('ほかの人がPDFを変更しました。画面を読み込み直してください');
  }
  if (previous) await removeReplacedFile(db, bucket, previous);
  return { fileId: id, originalFilename: file.name };
}

export async function detachTaskPdf(
  db: D1Database,
  bucket: R2Bucket,
  user: AppUser,
  caseId: string,
  taskId: string,
) {
  const task = await staffTask(db, user, caseId, taskId);
  if (!task.attachment_file_id) return;
  const updated = await db
    .prepare('UPDATE case_tasks SET attachment_file_id=NULL WHERE id=? AND attachment_file_id=?')
    .bind(taskId, task.attachment_file_id)
    .run();
  if (updated.meta.changes) await removeReplacedFile(db, bucket, task.attachment_file_id);
}
