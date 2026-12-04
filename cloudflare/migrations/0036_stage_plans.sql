-- 演出ピン（#417、構想 docs/構想_式場360度ビュー.md 4.4・6.3）。
-- 書き込みは src/lib/d1/stage.ts の関数だけが行う。状態と版は席次（0017 の seating_charts）と同じ形で、
-- 案件ごとに stage_plans を1行持ち、ピン（stage_pins）は状態を持たず案件単位でまとめて提出・確定する。
--
--   stage_plans  draft（作成中）→ submitted（提出済み）→ approved（確定）／ returned（修正のお願い → 再び編集可）
--   stage_pins   x, y は会場図の割合（左上 0・右下 1、高砂が上）。height_m はスクリーン・照明などの床からの高さ。
--                path_json は入場ルートの点列（[[x,y],...]、始点は x, y と同じ）。ルート以外は NULL
CREATE TABLE stage_plans (
  case_id TEXT PRIMARY KEY REFERENCES wedding_cases(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'submitted', 'approved', 'returned')),
  version INTEGER NOT NULL DEFAULT 0,
  feedback TEXT,
  submitted_at TEXT,
  updated_by_user_id TEXT REFERENCES user_profiles(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE stage_pins (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES wedding_cases(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('route', 'position', 'flowers', 'screen', 'spotlight', 'cake_photo', 'bgm', 'memo')),
  label TEXT NOT NULL CHECK(length(trim(label)) > 0 AND length(label) <= 30),
  note TEXT CHECK(note IS NULL OR length(note) <= 500),
  x REAL NOT NULL CHECK(x BETWEEN 0 AND 1),
  y REAL NOT NULL CHECK(y BETWEEN 0 AND 1),
  height_m REAL CHECK(height_m IS NULL OR height_m BETWEEN 0 AND 10),
  path_json TEXT CHECK((kind = 'route') = (path_json IS NOT NULL)),
  sort_order INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX stage_pins_case ON stage_pins(case_id, sort_order, id);

-- チャットのシステムメッセージに stage_submitted / stage_approved / stage_returned を足す。
-- SQLite は CHECK を変えられないので、0029 と同じく case_messages を作り直す。
-- 古い表を消すと、参照している case_message_refs（CASCADE）と case_tasks.source_message_id（SET NULL）も
-- 消えてしまうので、先に退避して作り直したあとに戻す。
PRAGMA defer_foreign_keys = true;
CREATE TABLE case_messages_new (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES wedding_cases(id) ON DELETE CASCADE,
  sender_user_id TEXT REFERENCES user_profiles(id),
  body_enc TEXT,
  created_at TEXT NOT NULL,
  deleted_at TEXT,
  kind TEXT NOT NULL DEFAULT 'user' CHECK (kind IN ('user','system')),
  event_type TEXT CHECK (event_type IS NULL OR event_type IN ('task_submitted','task_approved','task_returned','task_due_soon','task_overdue','seating_submitted','seating_approved','seating_returned','task_created','stage_submitted','stage_approved','stage_returned')),
  actor_user_id TEXT REFERENCES user_profiles(id),
  dedupe_key TEXT,
  CHECK ((kind='user' AND sender_user_id IS NOT NULL AND event_type IS NULL) OR (kind='system' AND sender_user_id IS NULL AND event_type IS NOT NULL))
);
INSERT INTO case_messages_new(id,case_id,sender_user_id,body_enc,created_at,deleted_at,kind,event_type,actor_user_id,dedupe_key)
  SELECT id,case_id,sender_user_id,body_enc,created_at,deleted_at,kind,event_type,actor_user_id,dedupe_key FROM case_messages;
CREATE TABLE stage_refs_backup AS SELECT message_id,position,ref_type,ref_id FROM case_message_refs;
CREATE TABLE stage_sources_backup AS SELECT id,source_message_id FROM case_tasks WHERE source_message_id IS NOT NULL;
DROP TABLE case_messages;
ALTER TABLE case_messages_new RENAME TO case_messages;
CREATE INDEX idx_case_messages_case ON case_messages(case_id, created_at, id);
CREATE UNIQUE INDEX idx_case_messages_dedupe ON case_messages(dedupe_key) WHERE dedupe_key IS NOT NULL;
DELETE FROM case_message_refs;
INSERT INTO case_message_refs(message_id,position,ref_type,ref_id)
  SELECT message_id,position,ref_type,ref_id FROM stage_refs_backup;
UPDATE case_tasks SET source_message_id=(SELECT b.source_message_id FROM stage_sources_backup b WHERE b.id=case_tasks.id)
  WHERE id IN (SELECT id FROM stage_sources_backup);
DROP TABLE stage_refs_backup;
DROP TABLE stage_sources_backup;
