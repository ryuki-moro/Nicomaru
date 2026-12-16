-- 監査ログと添付ファイルの検索用の索引（#647）。どれも全件走査になっていた。
--
--   audit_logs_created         監査ログの保持期限の削除（api/internal/audit-log-purge）が created_at だけで探す
--   audit_logs_action_created  監視（d1/monitoring.ts）がログイン失敗を action と created_at で数える
--   storage_files_case         提出のたびの容量集計（d1/files.ts）と案件の削除（d1/case-purge.ts）が case_id で探す
CREATE INDEX IF NOT EXISTS audit_logs_created ON audit_logs(created_at);
CREATE INDEX IF NOT EXISTS audit_logs_action_created ON audit_logs(action,created_at);
CREATE INDEX IF NOT EXISTS storage_files_case ON storage_files(case_id);
