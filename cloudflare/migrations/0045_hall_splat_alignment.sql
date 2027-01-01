-- 会場の3D（splat、0038）を会場図に合わせた向き・縮尺・位置（#965）。
--
--   venue_halls.splat_alignment  JSON {flip, yaw, scale, x, y, z}（src/lib/splatAlign.ts の SplatAlignment）。
--                                NULL なら 0038 のとおり、splat の座標をそのまま会場図の座標とみなす
ALTER TABLE venue_halls ADD COLUMN splat_alignment TEXT CHECK(splat_alignment IS NULL OR json_valid(splat_alignment));
