# デモ用の架空会場「ホール・ミナモ」の360度画像

式場ストリートビュー（親 Issue #409）のデモ環境・開発用の素材。実在の式場・ブランドとは関係のない、3DCG で作った架空の披露宴会場。
DB への投入は `scripts/d1-demo-fixtures.mjs`（#414）で行う。

## 中身

| ファイル                       | 内容                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------ |
| `panoramas/{地点}-{照明}.webp` | 正距円筒（2:1、6144×3072）の360度画像。6地点 × 2照明（`normal` 通常 / `reception` 披露宴） |
| `venue.json`                   | 会場の実寸・高砂・卓・柱・スクリーン・入口と、各画像の撮影位置・高さ・向き・照明           |
| `hall-map.png`                 | 会場図（真上からの描画に卓・高砂・撮影地点を書き込んだもの）。1m = 100px                   |
| `venue.spz`                    | 3D再構成（Gaussian splat、SPZ 形式、24.35MB）。座標は下の「3D再構成」の式で会場図に直す    |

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

## 3D再構成（splat、#439）

Phase 4（#420 の調査資料 5章）の試験。カメラ位置が既知の3DCGから多視点を描き、SfM を省いて Brush で学習した。

### 再生成

```sh
B="C:/Program Files/Blender Foundation/Blender 5.2/blender.exe"
O=scripts/design/venue360/out
"$B" --background --factory-startup --python scripts/design/venue360/build_venue.py -- multiview --out $O
brush_app.exe $O/colmap --export-every 10000 --export-path $O/brush
node scripts/design/venue360/to_spz.mjs <spark>/dist/spark.module.js $O/brush/export_30000.ply demo/venue-360/venue.spz
```

- `multiview` は透視画像を `out/colmap/images/`、カメラを `out/colmap/sparse/0/`（COLMAP テキスト形式: `cameras.txt` は PINHOLE 1台、`images.txt` は world→camera の四元数と並進、`points3D.txt` は初期点）に書く。
  並び・画角・解像度は `venue_spec.py` の `MULTIVIEW_*`。試すときは `--res 300 --limit 12 --points 20000`。途中から続けるときは `--resume`。
- 軸: Blender のカメラ（x右・y上・-z前）→ COLMAP（x右・y下・z前）は y と z を反転。ワールドは Blender のまま（単位 m）。
- 初期点はメッシュの表面から面積に比例して 15万点取り、色は素材の基本色（色の帯は平均）。
- Brush は v0.3.0 の Windows 版（[公式リリース](https://github.com/ArthurBrussee/brush/releases/tag/v0.3.0)、Apache-2.0）をリポジトリの外に置いて使う。COLMAP のワールド座標をそのまま使う（正規化しない）。
- SPZ への変換は Spark（`@sparkjsdev/spark` 2.4.0、MIT）の `transcodeSpz`。アプリの依存にはせず、リポジトリの外に `npm install @sparkjsdev/spark@2.4.0 three` したものを指す。
  Niantic の spz（MIT）は npm / PyPI に公式の配布物が無く、手元にビルド環境が無いので使わなかった。

### 会場図座標へ直す式

`venue.spz` は `to_spz.mjs` で Blender 座標から three.js の座標に直してある（X 軸まわりに -90 度、平行移動なし、縮尺 1）。

| 座標                                        | 会場図 (x, y)・床からの高さ h                                    |
| ------------------------------------------- | ---------------------------------------------------------------- |
| `venue.spz`（three: X, Y, Z）               | x = X / 18、y = Z / 12、h = Y                                    |
| 逆向き                                      | (X, Y, Z) = (x × 18, h, y × 12)                                  |
| Brush の PLY・COLMAP（Blender: Xb, Yb, Zb） | x = Xb / 18、y = −Yb / 12、h = Zb                                |
| Blender → three（`to_spz.mjs`）             | (X, Y, Z) = (Xb, Zb, −Yb)、四元数 [x, y, z, w] = [−√½, 0, 0, √½] |

- 会場図の上（高砂）は three の −Z。方位 heading（上 = 0、時計回り）の向きは (sin heading, 0, −cos heading)。
- 確かめ方: 学習後の PLY で、卓の天板（高さ 0.70〜0.80m、中心から 0.95m 以内）のガウシアンの重心を上の式で直すと、8卓とも `venue.json` の位置から 2〜8cm。
  高砂（ステージ上 1.05m）は 18cm（点が 52個と少ない）。Spark の真上からの表示でも、卓・高砂の中心に置いた印がそれぞれの上に乗った。

### 結果（2026-12-07、RTX 4060 Laptop 8GB）

| 項目         | 値                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------- |
| 多視点       | 280枚（28地点 × 目の高さ 1.3m で6方向＋2.6m から30度見下ろし4方向）、1200×800、水平画角80度 |
| 描画         | 約49分（Cycles 32 サンプル＋ノイズ除去、通常照明）                                          |
| 学習         | Brush v0.3.0 の既定（30000 ステップ）で 30.4分、VRAM 約3GB                                  |
| ガウシアン数 | 1,101,308（10000 ステップの時点では 811,989）                                               |
| 大きさ       | PLY 260MB → **SPZ 24.35MB**（SH 3次。10000 ステップの時点は 16.1MB）                        |
| 読み込み     | Spark で 1.0〜1.9秒（ローカル配信）                                                         |

fps は、使い捨てのページ（Spark 2.4.0 + three 0.181）で目の高さ 1.2m を一周しながら向きを回し、10秒数えた（Chrome、Playwright）。

| 条件                               | 内蔵 GPU（Intel UHD） | RTX 4060 Laptop |
| ---------------------------------- | --------------------- | --------------- |
| PC 1280×800（DPR 1）               | 37〜44                | 131             |
| PC 1920×1080（DPR 1）              | 3〜28（ばらつき大）   | 128             |
| スマホ相当 390×844・DPR 3・CPU 1/4 | 19〜21                | 95              |
| スマホ相当 390×844・DPR 2・CPU 1/4 | 37〜38                | 98              |

- 実機のスマホでは測っていない（未確認）。「スマホ相当」は画面の大きさと CPU だけを合わせたもので、GPU は PC のまま。
- 見た目: 目の高さから会場の奥・卓の並び・高砂・スクリーン・シャンデリアは読める。カメラのすぐ近くの椅子はぼやける。カメラを置いていない所（天井より上・壁の外）は崩れる。

### 条件（#439）と結論

- 30MB 以内: **満たす**（24.35MB。Workers の Static Assets の 1ファイル 25MiB にも収まるが、置き場所は調査資料 5.4 のとおり R2）。
- 手元のスマホで 20fps 以上: **未確認**（実機で測れていない）。スマホ相当では DPR 3 で 19〜21fps と境目、DPR 2 に抑えると 37〜38fps。
- 結論: #440（Spark での表示）は見送らない。ただし #440 で最初に実機のスマホで 20fps 以上を確かめ、DPR の上限 2 を既定にする。実機で届かなければ #440 は見送る。

### アプリでの表示（#440）

- 席次・演出の 360度ビューの下に「3Dで歩く（試験）」が出る。出るのは会場の `venue_halls.splat_object_key` があり、URL に `?experimental=1` を付けたときだけ（2026-12-11 の見直し、`docs/構想_式場360度ビュー.md` 11章）。今の地点・向きから目の高さ 1.2m で歩き始め、卓名・高砂・演出ピンを上の式で同じシーンに置く。
- splat は R2 に置き、`GET /api/halls/{hallId}/splat` が写真と同じ権限を確かめてからストリームで返す。デモ（`npm run demo`）では `scripts/d1-demo-fixtures.mjs` がこのファイルを入れる（既にデモのデータがあるときは `npm run demo -- --reset`）。
- 実際の会場の SPZ（30MB まで）は、スタッフの会場の画面（`/venues/{venueId}/halls/{hallId}`）の「会場の3D」から登録・差し替え・削除する（#964）。8MB ずつ送り、R2 の multipart でつなぐ。同じ画面から「3Dで歩く（試験）」で確かめられる。
- スキャンした3Dの向き・縮尺・位置は、同じ画面の「会場図に合わせる」で、真上から見た3Dと会場図の同じ場所を2〜3点タップして合わせる（#965）。値は `venue_halls.splat_alignment`（`src/lib/splatAlign.ts`）。床の高さは3Dから自動で決める。このファイル（`venue.spz`）は会場図の座標と同じなので、合わせなくてよい。
- 描画の DPR は既定で 2 まで。画面の「fps を表示（確認用）」で隅に fps と DPR が出るので、実機のスマホで 20fps 以上かを測れる。
