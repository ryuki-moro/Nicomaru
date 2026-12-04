"""会場図・撮影地点の記録と、実際の描画が一致するかを確かめる。

  python scripts/design/venue360/verify.py <beacons のフォルダ>

1. demo/venue-360/venue.json の卓が src/lib/seating/layout.ts の wide/round8 と同じ並びか
2. 検証用の真上図（卓の位置に発光球）で、球の位置が JSON の (x, y) と一致するか
3. 検証用の360度画像で、球の位置が構想資料 4.2 の式（x, y, height_m, yaw_offset_deg）で求めた位置と一致するか
許容差: 真上図 0.002（3.6cm）、360度画像 0.3 度。
"""
import json
import math
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[3]
venue = json.loads((ROOT / "demo/venue-360/venue.json").read_text(encoding="utf-8"))
hall = venue["hall"]
W, D, TH = hall["width_m"], hall["depth_m"], hall["table_height_m"]
beacons = Path(sys.argv[1])
COLORS = [
    (1, 0, 0), (0, 1, 0), (0, 0, 1), (1, 1, 0),
    (1, 0, 1), (0, 1, 1), (1, 0.5, 0), (0.5, 0, 1),
    (1, 1, 1),
]
targets = [(t["x"], t["y"]) for t in venue["tables"]] + [(hall["takasago_x"], hall["takasago_y"])]
failures = []


def check(ok, msg):
    print(("OK  " if ok else "NG  ") + msg)
    if not ok:
        failures.append(msg)


# 1. layout.ts と同じか
src = (ROOT / "src/lib/seating/layout.ts").read_text(encoding="utf-8")
m = re.search(r"wide:\s*\[\s*\{\s*key: 'round8'.*?gridTables\(\[([^\]]+)\],\s*\[([^\]]+)\]", src, re.S)
xs = [float(v) for v in m.group(1).split(",")]
ys = [float(v) for v in m.group(2).split(",")]
expected = [(x, y) for y in ys for x in xs]
check(expected == [(t["x"], t["y"]) for t in venue["tables"]], f"卓8つが layout.ts wide/round8 と同じ: {expected}")


def centroid(img, color, wrap=False):
    """色が近い画素の重心（u, v は 0〜1）。wrap=True なら左右がつながる円周として平均する"""
    lin = np.array(color, dtype=float)  # 発光の色（線形）→ sRGB の画素値
    c = np.where(lin <= 0.0031308, lin * 12.92, 1.055 * lin ** (1 / 2.4) - 0.055) * 255
    dist = np.abs(img[..., :3].astype(float) - c).max(axis=-1)
    vs, us = np.nonzero(dist < 25)
    if len(us) == 0:
        return None
    h, w = img.shape[:2]
    v = (vs.mean() + 0.5) / h
    if wrap:
        a = 2 * math.pi * (us + 0.5) / w
        u = (math.atan2(np.sin(a).mean(), np.cos(a).mean()) / (2 * math.pi)) % 1.0
    else:
        u = (us.mean() + 0.5) / w
    return u, v


# 2. 真上図
top = np.asarray(Image.open(beacons / "topview.png").convert("RGB"))
for i, (tx, ty) in enumerate(targets):
    got = centroid(top, COLORS[i])
    if got is None:
        check(False, f"真上図: 球 {i} が見つからない")
        continue
    err = math.hypot(got[0] - tx, got[1] - ty)
    check(err < 0.002, f"真上図 {i + 1 if i < 8 else '高砂'}: JSON ({tx:.3f},{ty:.3f}) 描画 ({got[0]:.4f},{got[1]:.4f}) ずれ {err * W * 100:.1f}cm")


# 3. 360度画像
def predict(p, tx, ty):
    dx, dy = (tx - p["x"]) * W, (ty - p["y"]) * D
    dist = math.hypot(dx, dy)
    yaw = math.degrees(math.atan2(dx, -dy)) + p["yaw_offset_deg"]
    pitch = -math.degrees(math.atan((p["height_m"] - TH) / dist))
    return ((yaw + 180) % 360 - 180), pitch


seen = set()
for p in venue["panoramas"]:
    if p["point_id"] in seen:
        continue
    seen.add(p["point_id"])
    img = np.asarray(Image.open(beacons / f"{p['point_id']}.png").convert("RGB"))
    worst = 0.0
    for i, (tx, ty) in enumerate(targets):
        yaw, pitch = predict(p, tx, ty)
        got = centroid(img, COLORS[i], wrap=True)
        if got is None:
            check(False, f"{p['point_id']}: 球 {i} が見つからない")
            continue
        gy, gp = (got[0] - 0.5) * 360, (0.5 - got[1]) * 180
        err = max(abs((gy - yaw + 180) % 360 - 180), abs(gp - pitch))
        worst = max(worst, err)
    check(worst < 0.3, f"360度 {p['point_id']}: 卓8つ＋高砂の 式と描画の最大ずれ {worst:.3f}度")

print("失敗:", len(failures))
sys.exit(1 if failures else 0)
