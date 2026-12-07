-- チャットの参照に演出ピン（stage_pin、#418）を足す。ref_id は stage_pins.id。
-- SQLite は CHECK を変えられないので、0029 と同じく case_message_refs を作り直す。
-- case_message_refs を参照する表は無いので、写して入れ替えるだけでよい。
-- 演出ピンの外部キーは張らない（ピンが消えてもメッセージの参照は残し、画面で「削除された演出ピン」と出す）。
CREATE TABLE case_message_refs_new (
  message_id TEXT NOT NULL REFERENCES case_messages(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 2),
  ref_type TEXT NOT NULL CHECK (ref_type IN ('task','guest','seating','stage_pin')),
  ref_id TEXT NOT NULL,
  PRIMARY KEY (message_id, position)
);
INSERT INTO case_message_refs_new(message_id,position,ref_type,ref_id)
  SELECT message_id,position,ref_type,ref_id FROM case_message_refs;
DROP TABLE case_message_refs;
ALTER TABLE case_message_refs_new RENAME TO case_message_refs;
