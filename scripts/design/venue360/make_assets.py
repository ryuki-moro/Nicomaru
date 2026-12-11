"""Blender の描画結果から、デモ用の資産を demo/venue-360/ に書き出す。

  python scripts/design/venue360/make_assets.py <描画フォルダ> [--quality 90]

- <描画フォルダ>/{地点}-{照明}.png → demo/venue-360/panoramas/{地点}-{照明}.webp
- <描画フォルダ>/topview.png に卓・高砂・撮影地点を書き込み → demo/venue-360/hall-map.png
- 会場の実寸・卓・撮影地点の記録 → demo/venue-360/venue.json
"""
import json
import math
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import venue_spec as S  # noqa: E402

ROOT = HERE.parents[2]
DEST = ROOT / "demo/venue-360"
src = Path(sys.argv[1])
quality = int(sys.argv[sys.argv.index("--quality") + 1]) if "--quality" in sys.argv else 90
(DEST / "panoramas").mkdir(parents=True, exist_ok=True)

panoramas = []
for p in S.SHOTS:
    for variant in S.VARIANTS:
        name = f"{p['id']}-{variant}"
        png = src / f"{name}.png"
        webp = DEST / "panoramas" / f"{name}.webp"
        if not png.exists():  # 古い WebP を使い回さない
            raise SystemExit(f"missing: {png}")
        Image.open(png).convert("RGB").save(webp, "WEBP", quality=quality, method=6)
        w, h = Image.open(webp).size
        panoramas.append(
            {
                "id": name,
                "point_id": p["id"],
                "label": p["label"],
                "file": f"panoramas/{name}.webp",
                "variant": variant,
                "variant_label": S.VARIANT_LABEL[variant],
                "x": p["x"],
                "y": p["y"],
                "height_m": p["height_m"],
                "heading_deg": p["heading_deg"],
                "yaw_offset_deg": S.yaw_offset_deg(p["heading_deg"]),
                "width_px": w,
                "height_px": h,
                "bytes": webp.stat().st_size,
            }
        )

venue = {
    "about": "デモ用の架空会場（3DCG）。実在の式場・ブランドとは関係ない。再生成は README.md を参照",
    "coordinate_system": {
        "x_y": "会場図の割合。左上 0・右下 1。上が高砂（前の壁）、左が新郎側。src/lib/seating/layout.ts の卓の x,y と同じ意味",
        "meters": "X = x * width_m（左の壁から）、Y = y * depth_m（前の壁から）",
        "height_m": "会場の床からのカメラの高さ（高砂ステージ上の地点もステージ床ではなく会場の床から）",
        "heading_deg": "画像の中心（横 50%）が向く方位。会場図の上 = 0、時計回り",
        "yaw_offset_deg": "写真上の水平角 = 会場図での方位 atan2(dx, -dy) + yaw_offset_deg（度、-180〜180）。写真上の水平角は画像中心が 0、右へ正。heading_deg の符号を反転した値",
        "image": "正距円筒（2:1）。横 0〜100% が水平角 -180〜+180 度、縦 0〜100% が仰角 +90〜-90 度",
    },
    "hall": {
        "name": S.HALL_NAME,
        "hall_shape": S.HALL_SHAPE,
        "width_m": S.WIDTH_M,
        "depth_m": S.DEPTH_M,
        "ceiling_height_m": {"edge": S.CEIL_EDGE_M, "center": S.CEIL_CENTER_M},
        "takasago_x": S.TAKASAGO_X,
        "takasago_y": S.TAKASAGO_Y,
        "table_height_m": S.TABLE_HEIGHT_M,
        "stage": {"x0": S.STAGE[0] / S.WIDTH_M, "x1": S.STAGE[1] / S.WIDTH_M, "y1": S.STAGE[2] / S.DEPTH_M, "height_m": S.STAGE_HEIGHT_M},
        "pillar": {"x": S.PILLAR[0], "y": S.PILLAR[1], "size_m": S.PILLAR_SIZE_M},
        "screen": {
            "x": S.SCREEN[0] / S.WIDTH_M,
            "y": 0.0,
            "width_m": S.SCREEN[1],
            "bottom_m": S.SCREEN[2],
            "height_m": S.SCREEN[3],
        },
        "entrance": {"x": S.ENTRANCE[0] / S.WIDTH_M, "y": 1.0, "width_m": S.ENTRANCE[1], "height_m": S.ENTRANCE[2]},
        "windows": {"wall": "right", "y": [round(-v / S.DEPTH_M, 4) for v in S.WINDOWS_Y], "width_m": S.WINDOW[0]},
    },
    "layout_template": {"hall_shape": "wide", "key": "round8", "source": "src/lib/seating/layout.ts"},
    "tables": [
        {"name": f"{i + 1}卓", "x": x, "y": y, "diameter_m": S.TABLE_DIAMETER_M, "capacity": 8}
        for i, (x, y) in enumerate(S.TABLES)
    ],
    "map_image": {"file": "hall-map.png", "px_per_m": S.MAP_PX_PER_M},
    "panoramas": panoramas,
}
(DEST / "venue.json").write_text(json.dumps(venue, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

# ---------------------------------------------------------------- 会場図
top = src / "topview.png"
if top.exists():
    img = Image.open(top).convert("RGB")
    Wp, Hp = img.size
    pad_t, pad_b, pad_x = 70, 90, 70
    canvas = Image.new("RGB", (Wp + pad_x * 2, Hp + pad_t + pad_b), (250, 248, 244))
    canvas.paste(img, (pad_x, pad_t))
    d = ImageDraw.Draw(canvas)
    f = ImageFont.truetype("C:/Windows/Fonts/meiryo.ttc", 26)
    fs = ImageFont.truetype("C:/Windows/Fonts/meiryo.ttc", 20)
    fb = ImageFont.truetype("C:/Windows/Fonts/meiryob.ttc", 30)

    def P(x, y):
        return pad_x + x * Wp, pad_t + y * Hp

    def label(x, y, text, font=f, fill=(30, 30, 30)):
        bb = d.textbbox((0, 0), text, font=font)
        w, h = bb[2] - bb[0], bb[3] - bb[1]
        d.rounded_rectangle((x - w / 2 - 6, y - h / 2 - 6, x + w / 2 + 6, y + h / 2 + 8), 6, fill=(255, 255, 255))
        d.text((x - w / 2, y - h / 2 - bb[1] + 1), text, font=font, fill=fill)

    d.rectangle((pad_x, pad_t, pad_x + Wp, pad_t + Hp), outline=(40, 40, 40), width=3)
    d.text((pad_x, 14), f"{S.HALL_NAME}  幅 {S.WIDTH_M:g}m × 奥行き {S.DEPTH_M:g}m（上が高砂・左が新郎側）", font=fb, fill=(30, 30, 30))
    r = S.TABLE_DIAMETER_M / 2 / S.WIDTH_M * Wp
    for t in venue["tables"]:
        cx, cy = P(t["x"], t["y"])
        d.ellipse((cx - r, cy - r, cx + r, cy + r), outline=(153, 53, 86), width=4)
        label(cx, cy, t["name"])
    tx, ty = P(S.TAKASAGO_X, S.TAKASAGO_Y)
    label(tx, ty, "高砂", fill=(153, 53, 86))
    label(*P(S.PILLAR[0], S.PILLAR[1] - 0.045), "柱", font=fs)
    label(*P(S.SCREEN[0] / S.WIDTH_M, 0.035), "スクリーン", font=fs)
    label(*P(S.ENTRANCE[0] / S.WIDTH_M, 0.975), "入口", font=fs)
    label(*P(0.975, 0.5), "窓", font=fs)
    for p in S.SHOTS:
        cx, cy = P(p["x"], p["y"])
        a = math.radians(p["heading_deg"])
        ex, ey = cx + 55 * math.sin(a), cy - 55 * math.cos(a)
        d.line((cx, cy, ex, ey), fill=(20, 90, 200), width=5)
        for s in (-1, 1):
            b = a + math.pi + s * 0.5
            d.line((ex, ey, ex + 16 * math.sin(b), ey - 16 * math.cos(b)), fill=(20, 90, 200), width=5)
        d.ellipse((cx - 11, cy - 11, cx + 11, cy + 11), fill=(20, 90, 200), outline=(255, 255, 255), width=3)
        label(cx, cy + 34, f"{p['label']} {p['height_m']:g}m", font=fs, fill=(20, 90, 200))
    # 目盛り（1m ごと）
    y0 = pad_t + Hp + 18
    for i in range(int(S.WIDTH_M) + 1):
        x = pad_x + i * Wp / S.WIDTH_M
        d.line((x, y0, x, y0 + (14 if i % 3 == 0 else 7)), fill=(60, 60, 60), width=2)
        if i % 3 == 0:
            d.text((x - 10, y0 + 18), f"{i}m", font=fs, fill=(60, 60, 60))
    legend = "● 撮影地点と高さ（矢印は画像の中心の向き）"
    d.text((pad_x + Wp - d.textlength(legend, font=fs), 24), legend, font=fs, fill=(20, 90, 200))
    canvas.save(DEST / "hall-map.png", optimize=True)

total = sum(p["bytes"] for p in panoramas)
print(f"panoramas: {len(panoramas)} files, {total / 1e6:.1f} MB, max {max(p['bytes'] for p in panoramas) / 1e6:.2f} MB")
