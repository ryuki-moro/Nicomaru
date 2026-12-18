-- やることにプランナーが付けるPDF（Issue #875）。1件に1つ。実体は storage_files／R2（uploaded_by はプランナー）。
-- 見える範囲は案件の scope（src/lib/d1/files.ts の downloadFile）。案件の削除では storage_files より先に外す。
ALTER TABLE case_tasks ADD COLUMN attachment_file_id TEXT REFERENCES storage_files(id);
