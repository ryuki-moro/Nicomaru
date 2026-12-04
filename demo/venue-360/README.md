# デモ用の架空会場「ホール・ミナモ」の360度画像

式場ストリートビュー（親 Issue #409）のデモ環境・開発用の素材。実在の式場・ブランドとは関係のない、3DCG で作った架空の披露宴会場。
DB への投入は `scripts/d1-demo-fixtures.mjs`（#414）で行う。

## 中身

| ファイル                       | 内容                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------ |
| `panoramas/{地点}-{照明}.webp` | 正距円筒（2:1、6144×3072）の360度画像。6地点 × 2照明（`normal` 通常 / `reception` 披露宴） |
| `venue.json`                   | 会場の実寸・高砂・卓・柱・スクリーン・入口と、各画像の撮影位置・高さ・向き・照明           |
| `hall-map.png`                 | 会場図（真上からの描画に卓・高砂・撮影地点を書き込んだもの）。1m = 100px                   |

## 会場

- 横型（高砂が長い辺）。幅 18m × 奥行き 12m、天井高は壁際 4.2m・中央の折り上げ 4.6m。
- 高砂: ステージ（高さ 0.3m）の上、テーブル中心が `(0.5, 0.12)`（前の壁から 1.44m）。
- 円卓 8卓（直径 1.8m・各8席）: `src/lib/seating/layout.ts` の `LAYOUT_TEMPLATES.wide` の `round8` と同じ位置。
- 柱 1本（0.6m 角、`(0.27, 0.57)`）、スクリーン（前の壁の右寄り）、入口（奥の壁の中央）、窓（右の壁）。

## 座標と向き（`venue.json` の `coordinate_system` と同じ）

- `x, y`: 会場図の割合。左上 0・右下 1、上が高砂、左が新郎側。実寸は `X = x × width_m`、`Y = y × depth_m`。
- `height_m`: 会場の床からのカメラの高さ。客席は 1.2m、「高砂から客席」は 1.5m（ステージ 0.3m ＋ 1.2m）。
- `heading_deg`: 画像の中心（横 50%）が向く方位。会場図の上 = 0、時計回り。
- `yaw_offset_deg`: 構想資料 4.2 の `yawOffset`（単位は度）。写真上の水平角 = `atan2(dx, -dy)` + `yaw_offset_deg`。
  写真上の水平角は画像の中心が 0、右へ正（横 0%〜100% が -180〜+180 度）。`yaw_offset_deg = -heading_deg`。

## 再生成

Blender 5.2 で確認。素材はすべて手続き型（画像テクスチャ・外部素材を使わない）なので、出典の記録が要るものはない。

```sh
B="C:/Program Files/Blender Foundation/Blender 5.2/blender.exe"
O=scripts/design/venue360/out
"$B" --background --factory-startup --python scripts/design/venue360/build_venue.py -- panoramas --out $O
"$B" --background --factory-startup --python scripts/design/venue360/build_venue.py -- topview --out $O
"$B" --background --factory-startup --python scripts/design/venue360/build_venue.py -- beacons --out $O
python scripts/design/venue360/make_assets.py $O
python scripts/design/venue360/verify.py $O/beacons
npx prettier --write demo/venue-360
```

- 寸法・卓・撮影地点の定義は `scripts/design/venue360/venue_spec.py` だけ。変えたら上を全部流し直す。
- RTX 4060 Laptop で 12枚およそ 80分（通常 48・披露宴 96 サンプル＋ノイズ除去）。WebP（品質 90）は1枚 0.3〜0.4MB。試すときは `--res 1536 --only center-normal` で1枚だけ小さく描ける。
- `verify.py` は次の3つを確かめる: 卓が `layout.ts` の round8 と同じ／真上図で卓・高砂の位置が `venue.json` と一致（3.6cm 以内）／
  全地点の360度画像で、卓・高砂の写る位置が 4.2 の式で求めた位置と一致（0.3 度以内）。
  検証用の描画（`beacons`）は、卓と高砂の位置にだけ色の違う発光球を置いたもの。
