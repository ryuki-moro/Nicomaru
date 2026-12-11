-- 通知の二重送信・取りこぼしを防ぐ列と一意制約。
-- 既存行（本番に行があっても）は新しい列が NULL / 0 のまま残り、部分一意インデックスの対象外になる。
-- task_id・event_on: 日次生成の業務キー。同じ宿題・宛先・種別・日の通知を1通に保つ。
ALTER TABLE notifications ADD COLUMN task_id TEXT REFERENCES case_tasks(id) ON DELETE SET NULL;
ALTER TABLE notifications ADD COLUMN event_on TEXT;
-- event_key・event_hash: 手動送信の Idempotency-Key。同じ要求の再送で通知を増やさない。
ALTER TABLE notifications ADD COLUMN event_key TEXT;
ALTER TABLE notifications ADD COLUMN event_hash TEXT;
-- 送信権（claim_token・lease_until）と再試行の状態。同時実行ワーカーの二重送信を防ぎ、失敗は間隔を空けて回数内で再試行する。
ALTER TABLE notifications ADD COLUMN claim_token TEXT;
ALTER TABLE notifications ADD COLUMN lease_until TEXT;
ALTER TABLE notifications ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notifications ADD COLUMN next_attempt_at TEXT;
CREATE UNIQUE INDEX notifications_task_event_uk
  ON notifications(case_id, task_id, recipient_user_id, notification_type, event_on)
  WHERE task_id IS NOT NULL;
CREATE UNIQUE INDEX notifications_manual_event_uk
  ON notifications(case_id, recipient_user_id, event_key)
  WHERE event_key IS NOT NULL;
