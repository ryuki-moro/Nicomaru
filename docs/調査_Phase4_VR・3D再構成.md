# 調査: Phase 4（VR表示・動画からの地点生成・3D再構成）の方式（#420）

> 状態: 調査済み・**推奨案あり（実装する範囲の最終判断はチームで決める）**。2026-12-07 作成。
> 親: #409（式場の360度ビュー）。前提は `docs/構想_式場360度ビュー.md` の 4.2・6章・8章・10章、`docs/調査_360度ビューア選定.md`。
> 今の実装（main、#414〜#419）: Photo Sphere Viewer（PSV）5.15.1 の core / markers / virtual-tour / map、`three` 0.185.1（PSV の依存として入っている）。
> 写真は 6144×3072 の WebP を R2 に置き、`/api/halls/{hallId}/panoramas/{panoramaId}/image` で権限を確かめてから返している。

## 1. 結論

| 機能                         | 推奨                                                | ひとことで                                                                                                                                                                                                                                |
| ---------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| VRゴーグル表示               | **条件付きで実装する**（条件: 実機1台を用意できる） | PSV の stereo プラグインは WebXR ではなく、表示中は**マーカー（卓名・演出ピン）を全部隠す**ので使えない。three.js の WebXR で「VRで見る」専用の画面を作る。卓名・ピン・地点の矢印は three のスプライトで描く。試作で動作を確かめた（5.1） |
| 動画からの撮影地点の自動生成 | **今回は見送り**（将来候補）                        | COLMAP 4.1 以降が正距円筒を直接扱えるので技術的にはできる。ただし手元PCの処理・会場図への位置合わせ（結局2〜3点は手で指定）・失敗時の撮り直しが重く、静止画5〜10地点をタップで置く今の手間（数分）を下回らない                            |
| 3D再構成による自由移動       | **条件付きで実装する**（デモ会場だけの試験表示）    | 実会場の撮影→学習は機材・時間・品質のリスクが大きい。デモ用の3DCG会場ならカメラ位置が既知なので SfM を省いて splat を作れる。表示は Spark（MIT、three 用）。条件: 作った splat が SPZ で 30MB 以内・スマホで操作できる速さ                |

- 3つとも**今の会場図座標（0〜1・高砂が上）＋会場の実寸**にそのまま載る。新しい座標系は作らない（3D再構成だけ、splat の座標から会場図への相似変換を1回求める）。
- 実装する範囲の子Issue案は 9章（3件）。

## 2. 比較表

| 観点                   | VRゴーグル表示                                                                                      | 動画からの地点生成                                                                                                          | 3D再構成（Gaussian Splatting）                                                                                                   |
| ---------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 方式                   | three.js の WebXR（`immersive-vr`）で正距円筒を球の内側に貼る。既存の写真をそのまま使う             | 360度動画 → ffmpeg でフレーム抽出 → COLMAP（球面カメラ）で位置と向き → 既知点2〜3点で会場図へ相似変換 → JSON をアップロード | 多視点画像 → 学習（Brush / gsplat）→ SPZ 等に圧縮 → R2 → Spark で表示。卓名・ピンは同じ three のシーンに置く                     |
| 必要な機材             | Meta Quest（ブラウザー）または Apple Vision Pro。iPhone 単体は WebXR 非対応                         | 360度カメラ（動画を正距円筒 MP4 で書き出せるもの）、手元PC（COLMAP）                                                        | 学習用の NVIDIA GPU（手元の RTX 4060 Laptop 8GB で足りるかは未確認）。実会場なら多視点の撮影                                     |
| 新しい依存             | `three`（今も PSV 経由で 0.185.1 が入っている。直接 import するので同じ版で `package.json` に明記） | アプリには無し（手元のスクリプトだけ）                                                                                      | `@sparkjsdev/spark` 2.4.0（MIT）                                                                                                 |
| ブラウザーの読み込み量 | 試作の束（three 本体＋VRButton＋自作部分）で **約135KB（gzip）**。three は PSV と共有できる         | 変化なし                                                                                                                    | Spark＋three の最小の束で **約1.1MB（gzip）**（WASM を含む）＋ splat 本体（数十MB）                                              |
| Cloudflare 上での配信  | ○ 今の写真の API をそのまま使う。Workers 側の変更なし                                               | ○ 結果の JSON（地点の座標・向き）を今の API で登録するだけ。重い処理は Workers・Containers では行わない                     | ○ R2（1オブジェクト最大 5TiB）に置き、Worker で権限確認後にストリームで返せる。Static Assets（1ファイル 25MiB 上限）には置けない |
| 工数の見込み           | 2日（PR 1本）                                                                                       | 1〜2週（撮影の試行錯誤を含む。見送り）                                                                                      | 2日（splat 作成）＋2日（表示）                                                                                                   |
| 主なリスク             | 実機が無いと没入表示を確かめられない（CI では「非対応のときボタンを出さない」までしか試せない）     | 白い壁・繰り返し模様・暗い照明で推定が崩れる。会場図への合わせ込みで結局手作業が残る                                        | ファイルが大きい・スマホで重い。実会場では撮影と学習の品質が読めない。卓・人が写った状態で固定される                             |

## 3. VRゴーグル表示

### 3.1 PSV の stereo プラグインは使えない

- `@photo-sphere-viewer/stereo-plugin` 5.15.1（MIT、peer は core と gyroscope-plugin）。**WebXR ではなく three の `StereoEffect` による画面2分割**（Cardboard 型）。gyroscope プラグイン必須（[stereo][psv-stereo]、[API][psv-stereo-api]）。
- ソース（`index.module.js`）で確かめたこと:
  - `start()` は全画面・wake lock・画面の向きの固定・ジャイロを有効にし、`setCustomRenderer((r) => new StereoEffect(r))` に切り替え、**`markers.hideAllMarkers()` で全マーカーを隠す**。map・navbar も隠す。
  - viewer の `ClickEvent` を受けると `stop()` する。つまり**画面を叩くと立体表示が終わり、virtual-tour の矢印で地点を移ることもできない**。
- PSV core は `renderer.setAnimationLoop` で描くが、`renderer.xr` には一切触れていない（`xr`・`immersive` の参照 0件）。PSV のレンダラーで WebXR を有効にする公式の道は無い。
- → 卓名・演出ピンを見せたい今回の目的に合わない。

### 3.2 three.js の WebXR で「VRで見る」専用の画面を作る（推奨）

- `renderer.xr.enabled = true` と `VRButton`（three の examples）で、正距円筒を貼った球を `immersive-vr` で表示する。WebXR 公式サンプルにも同じ形の 360度写真の例がある（[webxr-samples 360-photos][xr-360]、[VRButton][three-vrbutton]）。
- **HTML のマーカーは没入表示に出ない**（DOM を描かないため）。卓名・ピン・地点の矢印は `CanvasTexture` のスプライトで描く。DOM Overlay は AR 向けで、`immersive-vr` で使えるかは未確認。
- 位置は今の純関数（`src/lib/panorama.ts` の `bearing` と 4.2 の式）をそのまま使う。写真上の向き（中心 0・右が正）を、`SphereGeometry` を `scale(-1, 1, 1)` した球の方向に直す式は 5.1 で確かめた。
- 地点の移動は、矢印のスプライトをコントローラーの `select`（Quest のトリガー、Vision Pro の視線＋つまむ）で選ぶ。PC での確認用にマウスのクリックでも同じ当たり判定を使う。
- 照明の切り替え・演出ピンの編集は VR では出さない（見るだけ）。編集は今の画面で行う。

### 3.3 対応端末

| 端末                                | 状況                                                                                                                                                           |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Meta Quest のブラウザー             | `immersive-vr` 対応。`navigator.xr.isSessionSupported('immersive-vr')` で判定する（[Meta][meta-webxr]）                                                        |
| Apple Vision Pro（visionOS Safari） | `immersive-vr` 対応（WWDC24）。許可のダイアログが出る（[WWDC24][wwdc24]）。`immersive-ar` は非対応（[Apple Developer Forums][apple-ar]）。既定で有効かは未確認 |
| Android Chrome                      | caniuse では一部対応（[caniuse][caniuse-webxr]）。スマホ＋簡易ゴーグル（Cardboard）で `immersive-vr` が使えるかは未確認                                        |
| iPhone / iPad の Safari             | WebXR 非対応（[caniuse][caniuse-webxr]）。「VRで見る」ボタンは出さない。今の画面（ジャイロ無し）で見てもらう                                                   |

- HTTPS 必須（本番・デモとも Workers / localhost なので満たす）。`Permissions-Policy` の `xr-spatial-tracking` は既定で `self` 許可（[MDN][mdn-xr-policy]）。このアプリは `Permissions-Policy` を出していない（`next.config.ts` の `headers()` で確認）ので追加の設定は要らない。iframe に埋め込む場合だけ `allow="xr-spatial-tracking"` が要る。

## 4. 動画からの撮影地点の自動生成

### 4.1 道具

| 道具            | 360度（正距円筒）                                                                                                                  | ライセンス                                                                                     | 備考                                                                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| COLMAP 4.1 以降 | **球面（equirectangular）カメラモデルを追加**（4.1.0 のリリースノート）。最新 4.2.1（[Releases][colmap-rel]、[4.1.0][colmap-410]） | BSD                                                                                            | Windows バイナリあり（[README][colmap-gh]）。`panorama_sfm.py` で透視画像に分けて rig として扱う方法もある（[Rig Support][colmap-rig]） |
| GLOMAP          | COLMAP の global mapper に統合済み。リポジトリは 2026-03 にアーカイブ（[glomap][glomap]）                                          | BSD-3-Clause                                                                                   |                                                                                                                                         |
| OpenSfM         | `spherical` / `equirectangular` カメラあり（[Geometry][opensfm-geo]）                                                              | BSD-2-Clause                                                                                   | README に「no longer under active development」（[OpenSfM][opensfm]）                                                                   |
| stella_vslam    | equirectangular を明示的に対応（THETA・Insta360 の例）（[stella_vslam][stella]）                                                   | BSD-2-Clause                                                                                   | Windows・保守状況は未確認                                                                                                               |
| OpenMVG         | README に球面カメラの記載なし（[openMVG][openmvg]）                                                                                | MPL-2.0                                                                                        |                                                                                                                                         |
| VGGT / MASt3R   | 学習ベースでカメラの位置・向きを出す                                                                                               | VGGT は商用可の重みが別、MASt3R は CC BY-NC-SA 4.0（非商用）（[VGGT][vggt]、[MASt3R][mast3r]） | CUDA 前提                                                                                                                               |

- フレームの切り出しは ffmpeg の `fps` / `select` フィルタ（[ffmpeg filters][ffmpeg]）。Insta360 Studio は 2:1 の MP4 で書き出せる（[Insta360][insta-export]）。RICOH THETA は公式 API で正距円筒 MP4（3840×1920 など）に変換できる（[THETA API][theta-api]）。

### 4.2 会場図への位置合わせ

- SfM の結果は向き・縮尺が任意。高砂・入口など**既知の点を2〜3個**、どこかのフレームでタップしてもらい、相似変換（Umeyama 法、[DOI][umeyama]）で会場図の実寸座標に合わせる。カメラの高さ（1.2m で統一）と床が平面であることも縮尺の手がかりになる。
- つまり「全地点をタップで置く」作業が「2〜3点を指定する」に減るだけで、手作業はなくならない。

### 4.3 処理の置き場所

- Workers では無理。Cloudflare Containers は GPU が「coming soon」、既定の上限 4 vCPU / 12GiB / 20GB disk（[Containers][cf-containers]、[Limits][cf-containers-limits]）。
- 現実的なのは手元PCの Python スクリプト（COLMAP を呼び、地点の JSON を作り、今の登録 API に送る）。プランナーに COLMAP を入れてもらうのは負担が大きい。

### 4.4 見送る理由

- 今の方式（静止画5〜10地点、会場図をタップ、高砂をタップ）で1会場は数分。動画方式は撮影→処理→位置合わせ→失敗時の撮り直しで、これより短くなる見込みが無い。
- 披露宴会場は白い壁・同じ形の卓や椅子の繰り返しが多く、SfM が崩れやすい条件にあたる（推測。実会場での検証が要る）。
- 手元に COLMAP・ffmpeg・360度カメラの動画が無く、デモ会場で試すにも Blender で歩行の動画を描く必要がある（12枚で約80分の描画なので、動画は数時間以上）。
- → `将来候補` とし、実会場の撮影が始まって地点数が多い（20地点以上）会場が出てきたら再検討する。

## 5. 3D再構成による自由移動

### 5.1 学習・変換の道具

| 道具                           | ライセンス                                  | 360度入力                        | 備考                                                                                                                    |
| ------------------------------ | ------------------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 3D Gaussian Splatting（INRIA） | 未確認（LICENSE.md を参照する形）。使わない | 無し（透視画像・COLMAP 前提）    | CUDA（CC 7.0 以上）、論文品質には VRAM 24GB 推奨（[gaussian-splatting][3dgs-gh]）                                       |
| gsplat / nerfstudio splatfacto | Apache-2.0                                  | 未確認                           | （[gsplat][gsplat]、[nerfstudio][nerfstudio]）                                                                          |
| Brush                          | Apache-2.0                                  | 無し（COLMAP / nerfstudio 形式） | Windows で動く。WebGPU。出力は `.ply` / `.compressed.ply`（[Brush][brush]）                                             |
| Postshot（Jawset）             | 商用ソフト（EULA）                          | 記載なし                         | 無料ライセンスは予告なく終了しうる（[EULA][postshot-eula]）。NVIDIA CC 7.5 以上・ネット接続が必要（[Jawset][postshot]） |

- 正距円筒を直接学習する方式は研究段階（例 Splatter-360、[arXiv][splatter360]）。実会場で使うなら360度写真・動画から透視画像を切り出して COLMAP → 学習になる。
- **3DCG のデモ会場なら近道がある**: `scripts/design/venue360/build_venue.py` はカメラ位置を自分で決めて描画しているので、多視点（例 150〜300枚の透視画像）を描き、カメラ位置を COLMAP のテキスト形式（`cameras.txt` / `images.txt`）で書き出せば SfM を省いて Brush / gsplat で学習できる（既知のカメラから学習する例: [arXiv 2505.18342][blender-colmap]、Blender アドオン Splatlight の紹介: [radiancefields][splatlight]、二次情報）。

### 5.2 Web での表示

| ライブラリ                       | 版・ライセンス                                   | 形式                                        | 所見                                                                                                                                                                                                        |
| -------------------------------- | ------------------------------------------------ | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Spark**（`@sparkjsdev/spark`） | 2.4.0（2026-10-20）、MIT、peer `three >=0.180.0` | PLY（圧縮含む）/ SPZ / SPLAT / KSPLAT / SOG | three のシーンに `SparkRenderer` と `SplatMesh` を足すだけで、卓名・ピンと同じシーンに置ける（[Spark][spark]）。README に「低性能のスマホでも速い」。束の中に LOD・WebXR の処理がある（数値・動作は未確認） |
| `@mkkellogg/gaussian-splats-3d`  | 0.4.7（2025-01）、MIT                            | ply / splat / ksplat                        | 開発停止。作者が Spark を勧めている。ソートは CPU、モバイルは「sub-optimal」（[GaussianSplats3D][mkkellogg]）                                                                                               |
| PlayCanvas（SuperSplat）         | MIT                                              | SOG（Streamed SOG で LOD）                  | three ではなく PlayCanvas エンジン。PSV と別のエンジンを抱えることになる（[SuperSplat][supersplat]、[formats][pc-formats]）                                                                                 |

→ 表示は Spark。three を PSV と共有でき、会場図座標の卓名・ピンを同じシーンに置ける。

### 5.3 ファイルサイズとスマホ

- 非圧縮 PLY は1ガウシアンあたり 248 バイト（SH 3次）。100万個で約 248MB（計算）。
- SPZ は PLY の約 1/10（[spz][spz]）、SOG は 15〜20 倍小さい（[PlayCanvas][pc-formats]。400万個で 42MB の例: [blog][pc-sog]）。
- 18m×12m の会場1つで何万〜何百万個になるかの公式の目安は無い。**100万個以下・SPZ で約 25MB** を目標にする（推測）。
- スマホでの fps の公式な数値はどのライブラリにも無い（未確認）。子Issueで実測する。

### 5.4 Cloudflare での配信

| 項目               | 値                                                                                                        |
| ------------------ | --------------------------------------------------------------------------------------------------------- |
| R2 の1オブジェクト | 最大 5TiB。単発アップロード 5GiB まで（[R2 limits][r2-limits]）                                           |
| R2 の Range        | GetObject で対応（[R2 S3 API][r2-s3]）                                                                    |
| Workers の応答本体 | 上限なし（ストリームで返せばメモリ 128MB を超えない）。CPU 時間は既定 30秒（[Workers limits][wk-limits]） |
| Static Assets      | **1ファイル 25MiB まで**（[Workers limits][wk-limits]）。splat は R2 に置く                               |
| CDN キャッシュ     | 1ファイル 512MB まで（Free/Pro/Business、[Workers limits][wk-limits]）                                    |

- 今の写真の API と同じく、Worker で権限を確かめてから R2 の本体を `Response` にそのまま流す形で配信できる（全部を読み込まない）。デモ会場の splat はデモ用の fixtures と同じ置き場所でよい。

### 5.5 会場図座標との位置合わせ

- splat の座標は学習の入力（カメラ位置）の座標系になる。3DCG のデモ会場では Blender の座標をそのまま使えるので、`venue_spec.py` の寸法から会場図の `(x, y)` へ直す式が決まる（回転・平行移動・縮尺1）。
- 実会場では SfM の座標になるので、4.2 と同じく既知点2〜3個で相似変換を求める。
- 卓名・ピンは会場図の `(x, y)` → 実寸 `(X, Y)` → three の `(X, 高さ, Y)` に置く。演出ピンの入場ルート（`path_json`）は床の上の線にできる。

## 6. 検証（使い捨てのスパイク）

リポジトリの外（一時フォルダー）で行い、リポジトリには入れていない。

| 確かめたこと                    | 結果                                                                                                                                                                                                                 |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| stereo プラグインの中身         | 5.15.1 のソースで `StereoEffect` の使用、`markers.hideAllMarkers()`、クリックで `stop()`、gyroscope 必須を確認（3.1）                                                                                                |
| PSV core が WebXR を扱うか      | `renderer.xr`・`immersive` の参照 0件。描画は `setAnimationLoop`                                                                                                                                                     |
| three（0.185）の WebXR 専用画面 | `demo/venue-360` の `center-normal.webp` と `venue.json` で作った。卓名（CanvasTexture のスプライト、4.2 の式）が写真の卓の真上に出た（中央から左前の 1卓・2卓で目視）。地点の矢印をクリックして「柱の後ろ」へ移れた |
| VR ボタンの判定                 | アプリ内ブラウザー（ヘッドセット無し）では `navigator.xr` はあるが `isSessionSupported('immersive-vr')` が false で、VRButton は「VR NOT SUPPORTED」になった。**没入表示そのものは実機が無く未確認**                 |
| 読み込み量                      | esbuild で束ねて gzip: WebXR 画面 約135KB（ほぼ three）、Spark＋three 約1.1MB（1,084,309 バイト）                                                                                                                    |

未確認: Quest・Vision Pro での没入表示と 6144×3072 の写真の読み込み時間、Android の簡易ゴーグル、Spark でのスマホの fps、COLMAP・Brush の実行（手元に入っていない）。

## 7. 構想資料との関係

- 構想 8章の Phase 4 の目安「研究要素あり。Phase 1〜3 と同じ会場図座標に載せる」は、VR・3D とも満たす。
- 構想 10章の残り3「3D 再構成の方式と Cloudflare 上での配信可否」は、この資料の 5章（方式: Brush で学習・Spark で表示、配信: R2＋Worker のストリームで可）で答える。

## 8. 実装する範囲（推奨）

1. **VRで見る**（条件付き）: Quest か Vision Pro を1台借りられることを条件に実装する。無ければ実装は見送り、この資料の 3章と試作を発表で示す。
2. **3Dで歩く（試験）**（条件付き）: デモ会場だけ。9章の子Issue案2で splat を作り、SPZ で 30MB 以内に収まらない・手元の中位スマホで操作がひどく重い（目安 20fps 未満）なら、案3には進まず見送りとする。
3. **動画からの地点生成**: 見送り（`将来候補` の Issue を立てる）。

## 9. 子Issueの案

`docs/Issueの立て方.md` の「作業」の形式。#409 の子Issueにする。2026-12-07 に #438・#439・#440 として作成した。

### 案1（#438）: VRゴーグルで会場の360度写真を見られるようにする

- **なぜやるか**: #409 の Phase 4。Quest / Vision Pro の新郎新婦が、会場をゴーグルで歩き回り、卓名・演出ピンを見られるようにする。方式は `docs/調査_Phase4_VR・3D再構成.md` 3章（PSV の stereo はマーカーが消えるので、three.js の WebXR で専用画面を作る）。
- **終わりの条件**:
  - [ ] WebXR の `immersive-vr` に対応した端末でだけ「VRで見る」が出て、写真・卓名・演出ピン・地点の矢印が見え、矢印を選んで地点を移れる
  - [ ] 非対応の端末（iPhone・PC）ではボタンが出ないことをテストで確かめている
  - [ ] デモ環境（`npm run demo`）でも同じように動く
- **先に終わっている必要があるIssue**: なし（#416 はマージ済み。#418 はチャットからピンを開く機能で、VR 表示は待たなくてよい）
- **種類**: コード ／ **Agent AI**: Codex使用可 ／ **難しさ**: むずかしい
- **手がかり**: 調査資料 3章・6章。`three` を PSV と同じ 0.185.1 で `package.json` に明記する（依存の追加になるのでチームの了承を取る）。実機を借りる当てが無ければ `決定待ち` にする。

### 案2（#439）: デモ会場の3D再構成データ（splat）を3DCGから作る

- **なぜやるか**: #409 の Phase 4。自由移動の表示（案3）が実用になるか、デモ会場で大きさと速さを確かめる。カメラ位置が既知の3DCGから作り、SfM を省く（調査資料 5.1）。
- **終わりの条件**:
  - [ ] `scripts/design/venue360/` に、多視点の描画とカメラ位置（COLMAP テキスト形式）を書き出す手順があり、Brush（Apache-2.0）で学習した splat が `demo/venue-360/` にある
  - [ ] splat の大きさ（SPZ）と、会場図座標へ直す式（変換の値）が README に書いてある
  - [ ] 30MB 以内・手元のスマホで 20fps 以上、を満たすかの結果が書いてある（満たさなければ案3は見送る）
- **先に終わっている必要があるIssue**: なし
- **種類**: 手作業 ／ **Agent AI**: Codex使用可 ／ **難しさ**: むずかしい

### 案3（#440）: デモ会場を3Dで歩ける試験表示を作る

- **なぜやるか**: #409 の Phase 4。地点に縛られずに会場を歩き、会場図座標の卓名・演出ピンを3Dの中で見られるようにする（調査資料 5章）。
- **終わりの条件**:
  - [ ] 会場に splat があるとき「3Dで歩く（試験）」が出て、Spark で表示し、卓名・演出ピンが会場図の位置に重なる
  - [ ] splat は R2 に置き、Worker で権限を確かめてからストリームで返している
  - [ ] デモ環境（`npm run demo`）で動く
- **先に終わっている必要があるIssue**: #439（の結果が条件を満たすこと）
- **種類**: コード ／ **Agent AI**: Codex使用可 ／ **難しさ**: むずかしい
- **手がかり**: `@sparkjsdev/spark`（MIT）の追加はチームの了承を取る。会場の表に splat の object_key を足す migration が要る。

### 参考: 将来候補として立てるもの

- 「360度動画から撮影地点を自動で並べる」— 4.4 の理由で今回は見送り。`将来候補` ラベル（自動で閉じる）。

## 10. 出典

（2026-12-04〜07 に確認。npm の版・ライセンスは `npm view` でも確かめた）

- Photo Sphere Viewer stereo: https://photo-sphere-viewer.js.org/plugins/stereo.html ／ API: https://photo-sphere-viewer.js.org/api/classes/StereoPlugin.StereoPlugin.html ／ package.json: https://cdn.jsdelivr.net/npm/@photo-sphere-viewer/stereo-plugin@5.15.1/package.json
- three.js VRButton: https://threejs.org/docs/pages/VRButton.html ／ StereoEffect: https://threejs.org/docs/pages/StereoEffect.html ／ npm: https://www.npmjs.com/package/three
- WebXR 360度写真のサンプル: https://immersive-web.github.io/webxr-samples/360-photos.html
- Meta Quest の WebXR: https://developers.meta.com/horizon/documentation/web/webxr-overview/
- WWDC24（visionOS の WebXR）: https://developer.apple.com/videos/play/wwdc2024/10066 ／ immersive-ar 非対応の回答: https://developer.apple.com/forums/thread/743655
- caniuse WebXR: https://caniuse.com/webxr
- MDN xr-spatial-tracking: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Permissions-Policy/xr-spatial-tracking
- MDN DeviceOrientationEvent.requestPermission: https://developer.mozilla.org/en-US/docs/Web/API/DeviceOrientationEvent/requestPermission_static
- COLMAP: https://github.com/colmap/colmap ／ Releases: https://github.com/colmap/colmap/releases ／ 4.1.0: https://github.com/colmap/colmap/releases/tag/4.1.0 ／ Rig Support: https://colmap.github.io/rigs.html
- GLOMAP: https://github.com/colmap/glomap
- OpenSfM: https://github.com/mapillary/OpenSfM ／ Geometry: https://opensfm.org/docs/geometry.html
- stella_vslam: https://github.com/stella-cv/stella_vslam
- OpenMVG: https://github.com/openMVG/openMVG
- VGGT: https://github.com/facebookresearch/vggt ／ MASt3R: https://github.com/naver/mast3r
- ffmpeg filters: https://ffmpeg.org/ffmpeg-filters.html
- Insta360 Studio の書き出し: https://onlinemanual.insta360.com/studio/en-us/operation-guide/file-management/file-export-instructions
- RICOH THETA API convertVideoFormats: https://docs-theta-api.ricoh360.com/web-api/commands/convertVideoFormats-request.html
- Umeyama (1991): https://doi.org/10.1109/34.88573
- Cloudflare Containers: https://www.cloudflare.com/products/containers/ ／ Limits: https://developers.cloudflare.com/containers/platform-details/limits/
- 3D Gaussian Splatting: https://github.com/graphdeco-inria/gaussian-splatting ／ 論文: https://arxiv.org/abs/2308.04079
- gsplat: https://github.com/nerfstudio-project/gsplat ／ nerfstudio: https://github.com/nerfstudio-project/nerfstudio
- Brush: https://github.com/ArthurBrussee/brush
- Postshot: https://www.jawset.com/ ／ EULA: https://activation.jawset.com/eula
- Splatter-360: https://arxiv.org/html/2412.06250v1
- 既知のカメラから学習する例: https://arxiv.org/pdf/2505.18342 ／ Splatlight（二次情報）: https://radiancefields.com/splatlight-generates-gaussian-splats-from-blender-scenes-without-a-colmap-solve
- Spark: https://github.com/sparkjsdev/spark ／ npm: https://www.npmjs.com/package/@sparkjsdev/spark
- GaussianSplats3D: https://github.com/mkkellogg/GaussianSplats3D
- SuperSplat: https://github.com/playcanvas/supersplat ／ 形式: https://developer.playcanvas.com/user-manual/gaussian-splatting/formats/ ／ SOG: https://blog.playcanvas.com/playcanvas-adopts-sogs-for-20x-3dgs-compression
- SPZ: https://github.com/nianticlabs/spz
- R2 limits: https://developers.cloudflare.com/r2/platform/limits/ ／ R2 S3 API: https://developers.cloudflare.com/r2/api/s3/api/
- Workers limits: https://developers.cloudflare.com/workers/platform/limits/

[psv-stereo]: https://photo-sphere-viewer.js.org/plugins/stereo.html
[psv-stereo-api]: https://photo-sphere-viewer.js.org/api/classes/StereoPlugin.StereoPlugin.html
[xr-360]: https://immersive-web.github.io/webxr-samples/360-photos.html
[three-vrbutton]: https://threejs.org/docs/pages/VRButton.html
[meta-webxr]: https://developers.meta.com/horizon/documentation/web/webxr-overview/
[wwdc24]: https://developer.apple.com/videos/play/wwdc2024/10066
[apple-ar]: https://developer.apple.com/forums/thread/743655
[caniuse-webxr]: https://caniuse.com/webxr
[mdn-xr-policy]: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Permissions-Policy/xr-spatial-tracking
[colmap-gh]: https://github.com/colmap/colmap
[colmap-rel]: https://github.com/colmap/colmap/releases
[colmap-410]: https://github.com/colmap/colmap/releases/tag/4.1.0
[colmap-rig]: https://colmap.github.io/rigs.html
[glomap]: https://github.com/colmap/glomap
[opensfm]: https://github.com/mapillary/OpenSfM
[opensfm-geo]: https://opensfm.org/docs/geometry.html
[stella]: https://github.com/stella-cv/stella_vslam
[openmvg]: https://github.com/openMVG/openMVG
[vggt]: https://github.com/facebookresearch/vggt
[mast3r]: https://github.com/naver/mast3r
[ffmpeg]: https://ffmpeg.org/ffmpeg-filters.html
[insta-export]: https://onlinemanual.insta360.com/studio/en-us/operation-guide/file-management/file-export-instructions
[theta-api]: https://docs-theta-api.ricoh360.com/web-api/commands/convertVideoFormats-request.html
[umeyama]: https://doi.org/10.1109/34.88573
[cf-containers]: https://www.cloudflare.com/products/containers/
[cf-containers-limits]: https://developers.cloudflare.com/containers/platform-details/limits/
[3dgs-gh]: https://github.com/graphdeco-inria/gaussian-splatting
[gsplat]: https://github.com/nerfstudio-project/gsplat
[nerfstudio]: https://github.com/nerfstudio-project/nerfstudio
[brush]: https://github.com/ArthurBrussee/brush
[postshot]: https://www.jawset.com/
[postshot-eula]: https://activation.jawset.com/eula
[splatter360]: https://arxiv.org/html/2412.06250v1
[blender-colmap]: https://arxiv.org/pdf/2505.18342
[splatlight]: https://radiancefields.com/splatlight-generates-gaussian-splats-from-blender-scenes-without-a-colmap-solve
[spark]: https://github.com/sparkjsdev/spark
[mkkellogg]: https://github.com/mkkellogg/GaussianSplats3D
[supersplat]: https://github.com/playcanvas/supersplat
[pc-formats]: https://developer.playcanvas.com/user-manual/gaussian-splatting/formats/
[pc-sog]: https://blog.playcanvas.com/playcanvas-adopts-sogs-for-20x-3dgs-compression
[spz]: https://github.com/nianticlabs/spz
[r2-limits]: https://developers.cloudflare.com/r2/platform/limits/
[r2-s3]: https://developers.cloudflare.com/r2/api/s3/api/
[wk-limits]: https://developers.cloudflare.com/workers/platform/limits/
