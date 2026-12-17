-- AI会話の履歴（Issue #806、#811）。方針は docs/AI会話.md。
-- 会話は案件単位。発言は新郎新婦（couple）とAI（ai）の2種類で、出典はAIの回答だけに付く。
-- 削除は案件アーカイブから180日の定期削除（case_purge）で案件と一緒に消す。
CREATE TABLE ai_conversations (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES wedding_cases(id),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_ai_conversations_case ON ai_conversations(case_id, updated_at DESC);

CREATE TABLE ai_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES ai_conversations(id),
  role TEXT NOT NULL CHECK (role IN ('couple', 'ai')),
  body TEXT NOT NULL,
  sources_json TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_ai_messages_conversation ON ai_messages(conversation_id, created_at, id);
