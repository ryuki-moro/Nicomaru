-- 照明の違う360度写真（#419、構想資料 4.1）。地点と写真を分ける。
--
--   hall_panoramas        撮影地点。位置・高さ・向きのずれ（yaw_offset、#415）・つながりは地点に付く
--   hall_panorama_photos  地点ごと・照明（variant）ごとの写真1枚。照明の種類と表示名は src/lib/panorama.ts
--
-- 0034 の hall_panoramas は1行が写真1枚で、variant 列を持っていた。その行をそのまま地点にし、
-- 写真（object_key・size_bytes・variant）を hall_panorama_photos へ移す。地点の id は変えないので、
-- つながりと R2 の写真（halls/{hall_id}/{id}.webp）はそのまま使える。
-- SQLite は UNIQUE の列を消せないため、表を作り直す。親を消すとつながりも消える（ON DELETE CASCADE）ので、
-- 先に地点・写真・つながりを退避してから、子・親の順に消して作り直す
CREATE TABLE hall_panoramas_old AS SELECT * FROM hall_panoramas;
CREATE TABLE hall_panorama_links_old AS SELECT * FROM hall_panorama_links;
DROP TABLE hall_panorama_links;
DROP TABLE hall_panoramas;
CREATE TABLE hall_panoramas (
  id TEXT PRIMARY KEY,
  hall_id TEXT NOT NULL REFERENCES venue_halls(id) ON DELETE CASCADE,
  x REAL NOT NULL CHECK(x BETWEEN 0 AND 1),
  y REAL NOT NULL CHECK(y BETWEEN 0 AND 1),
  height_m REAL NOT NULL DEFAULT 1.5 CHECK(height_m BETWEEN 0.3 AND 10),
  yaw_offset REAL NOT NULL DEFAULT 0,
  captured_at TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX hall_panoramas_hall ON hall_panoramas(hall_id, sort_order, id);
CREATE TABLE hall_panorama_photos (
  panorama_id TEXT NOT NULL REFERENCES hall_panoramas(id) ON DELETE CASCADE,
  variant TEXT NOT NULL CHECK(length(variant) BETWEEN 1 AND 20),
  object_key TEXT NOT NULL UNIQUE,
  size_bytes INTEGER NOT NULL CHECK(size_bytes > 0),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (panorama_id, variant)
);
CREATE TABLE hall_panorama_links (
  from_id TEXT NOT NULL REFERENCES hall_panoramas(id) ON DELETE CASCADE,
  to_id TEXT NOT NULL REFERENCES hall_panoramas(id) ON DELETE CASCADE,
  PRIMARY KEY (from_id, to_id),
  CHECK(from_id < to_id)
);
CREATE INDEX hall_panorama_links_to ON hall_panorama_links(to_id);
INSERT INTO hall_panoramas(id,hall_id,x,y,height_m,yaw_offset,captured_at,sort_order,active,created_at,updated_at)
  SELECT id,hall_id,x,y,height_m,yaw_offset,captured_at,sort_order,active,created_at,updated_at FROM hall_panoramas_old;
INSERT INTO hall_panorama_photos(panorama_id,variant,object_key,size_bytes,created_at,updated_at)
  SELECT id,variant,object_key,size_bytes,created_at,updated_at FROM hall_panoramas_old;
INSERT INTO hall_panorama_links(from_id,to_id) SELECT from_id,to_id FROM hall_panorama_links_old;
DROP TABLE hall_panorama_links_old;
DROP TABLE hall_panoramas_old;
