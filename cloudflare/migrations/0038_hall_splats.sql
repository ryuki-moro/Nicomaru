-- 会場の3D再構成（Gaussian splat、#440、調査資料 docs/調査_Phase4_VR・3D再構成.md 5章）。
--
--   venue_halls.splat_object_key  splat（SPZ）を置いた R2（FILES）の object_key。NULL なら splat は無い。
--                                 座標は three.js の (X, 高さ, Z) = (x × width_m, h, y × depth_m)（demo/venue-360/README.md）
--   venue_halls.splat_size_bytes  splat の大きさ（バイト）。読み込み中の表示に使う（NULL でも表示はできる）
--
-- 試験表示なのでアップロード画面は作らない。入れるのはデモの投入（scripts/d1-demo-fixtures.mjs）と手作業だけ。
-- 配信は GET /api/halls/{hallId}/splat（写真と同じ権限で確かめ、R2 の本体をストリームで返す）。
ALTER TABLE venue_halls ADD COLUMN splat_object_key TEXT CHECK(splat_object_key IS NULL OR length(splat_object_key) BETWEEN 1 AND 300);
ALTER TABLE venue_halls ADD COLUMN splat_size_bytes INTEGER CHECK(splat_size_bytes IS NULL OR splat_size_bytes > 0);
