-- FAQ一次回答（Issue #326、基本設計 9-7）の知識ソース。式場ごとの資料を1件=1チャンクで持つ。
-- 検索は D1 上のキーワード重なり（src/lib/ai/faq.ts）。埋め込み・Vectorize は使わない（docs/FAQ一次回答AI.md）。
CREATE TABLE venue_knowledge (
  id TEXT PRIMARY KEY,
  venue_id TEXT NOT NULL REFERENCES venues(id),
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 120),
  body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 1500),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_by TEXT REFERENCES user_profiles(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX venue_knowledge_venue_idx ON venue_knowledge(venue_id, active);
