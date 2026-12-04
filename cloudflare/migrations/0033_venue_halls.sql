-- 会場（ホール）の実寸と、案件の会場（#412、構想資料 6.2・6.3）。
-- 書き込みは src/lib/d1/halls.ts と src/lib/d1/cases.ts の関数だけが行う。
--
--   venue_halls          式場の会場。width_m × depth_m が会場図の縦横比になる。
--                        takasago_x / takasago_y は会場図の中の高砂の位置（左上 0・右下 1 の割合）
--   wedding_cases.hall_id 案件の会場（NULL 可）。同じ式場の会場だけを入れる（アプリ層で検証）。
--                        未設定の案件の会場図は今までどおり（横型 3:2・縦型 3:4）
--
-- 会場図の座標（seating_tables.pos_x / pos_y）は割合のままで、既存の卓データは変換しない。
CREATE TABLE venue_halls (
  id TEXT PRIMARY KEY,
  venue_id TEXT NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK(length(trim(name)) > 0 AND length(name) <= 30),
  hall_shape TEXT NOT NULL CHECK(hall_shape IN ('wide', 'tall')),
  width_m REAL NOT NULL CHECK(width_m BETWEEN 1 AND 200),
  depth_m REAL NOT NULL CHECK(depth_m BETWEEN 1 AND 200),
  takasago_x REAL NOT NULL DEFAULT 0.5 CHECK(takasago_x BETWEEN 0 AND 1),
  takasago_y REAL NOT NULL DEFAULT 0.04 CHECK(takasago_y BETWEEN 0 AND 1),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX venue_halls_venue ON venue_halls(venue_id, name, id);
ALTER TABLE wedding_cases ADD COLUMN hall_id TEXT REFERENCES venue_halls(id) ON DELETE SET NULL;
