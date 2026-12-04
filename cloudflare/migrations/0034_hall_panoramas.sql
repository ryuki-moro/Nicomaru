-- 会場の360度写真と地点間のつながり（#414、構想資料 6.3・6.4）。
-- 書き込みは src/lib/d1/panoramas.ts の関数だけが行う。
--
--   hall_panoramas       360度写真1枚＝撮影地点1つ。写真は R2（FILES）の object_key に置く
--                        （storage_files とは別枠。容量は式場ごとに size_bytes の合計で見る）。
--                        x / y は会場図の割合（左上 0・右下 1、高砂が上）、height_m はカメラの床からの高さ。
--                        yaw_offset は写真の中心の向きのずれ（ラジアン、右回りが正。補正は #415）。
--                        variant は照明の違い（#419）。今は 'normal' だけを使う
--   hall_panorama_links  地点間の移動。向きは持たず、from_id < to_id の1行で両方向に行き来できる
CREATE TABLE hall_panoramas (
  id TEXT PRIMARY KEY,
  hall_id TEXT NOT NULL REFERENCES venue_halls(id) ON DELETE CASCADE,
  object_key TEXT NOT NULL UNIQUE,
  size_bytes INTEGER NOT NULL CHECK(size_bytes > 0),
  x REAL NOT NULL CHECK(x BETWEEN 0 AND 1),
  y REAL NOT NULL CHECK(y BETWEEN 0 AND 1),
  height_m REAL NOT NULL DEFAULT 1.5 CHECK(height_m BETWEEN 0.3 AND 10),
  yaw_offset REAL NOT NULL DEFAULT 0,
  variant TEXT NOT NULL DEFAULT 'normal' CHECK(length(variant) BETWEEN 1 AND 20),
  captured_at TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX hall_panoramas_hall ON hall_panoramas(hall_id, sort_order, id);
CREATE TABLE hall_panorama_links (
  from_id TEXT NOT NULL REFERENCES hall_panoramas(id) ON DELETE CASCADE,
  to_id TEXT NOT NULL REFERENCES hall_panoramas(id) ON DELETE CASCADE,
  PRIMARY KEY (from_id, to_id),
  CHECK(from_id < to_id)
);
CREATE INDEX hall_panorama_links_to ON hall_panorama_links(to_id);
