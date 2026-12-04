"""デモ用の仮の360度写真（#414）を作る。#413 の3DCG画像が入ったら置き換える。

会場（ガーデンルーム・縦型 10m×16m、高砂は上の中央）を単純な箱として描いた正距円筒画像。
画像の中心が会場図の上（高砂側）、右回りが正（yaw_offset 0）。床に1mの格子、高砂の台、
壁の色を面ごとに変え、方向の文字（高砂・入口・新郎側・新婦側）を水平線の上に置く。

使い方: python scripts/demo/panorama-placeholder.py
出力: scripts/demo/panoramas/{1..4}.webp（scripts/demo/panoramas.json の地点と同じ並び）
"""

import json
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).parent
SPEC = json.loads((ROOT / "panoramas.json").read_text(encoding="utf-8"))
W_M, D_M, CEIL = SPEC["widthM"], SPEC["depthM"], 4.0
TX, TY = SPEC["takasagoX"] * W_M, SPEC["takasagoY"] * D_M
OUT_W, OUT_H = 2048, 1024
FONT = ImageFont.truetype("C:/Windows/Fonts/meiryo.ttc", 44)

WALLS = {  # 面ごとの色（前＝高砂側、後＝入口側）
    "front": (214, 170, 176),
    "back": (180, 196, 214),
    "left": (206, 198, 176),
    "right": (188, 208, 186),
}


def render(cx: float, cy: float, h: float) -> Image.Image:
    u = (np.arange(OUT_W) + 0.5) / OUT_W
    v = (np.arange(OUT_H) + 0.5) / OUT_H
    yaw = (u - 0.5) * 2 * math.pi
    pitch = (0.5 - v) * math.pi
    yaw, pitch = np.meshgrid(yaw, pitch)
    dx, dy = np.sin(yaw), -np.cos(yaw)  # 会場図の右が +x、下が +y
    with np.errstate(divide="ignore", invalid="ignore"):
        tx = np.where(dx > 0, (W_M - cx) / dx, np.where(dx < 0, -cx / dx, np.inf))
        ty = np.where(dy > 0, (D_M - cy) / dy, np.where(dy < 0, -cy / dy, np.inf))
    dist = np.minimum(tx, ty)
    face = np.where(
        tx < ty, np.where(dx > 0, "right", "left"), np.where(dy > 0, "back", "front")
    )
    z = h + dist * np.tan(pitch)
    img = np.zeros((OUT_H, OUT_W, 3), dtype=np.float32)
    for name, color in WALLS.items():
        img[face == name] = color
    # 壁の目地（0.5m ごとの横線）
    img[(np.abs((z % 0.5) - 0.25) > 0.235)] *= 0.9
    # 床
    floor = z < 0
    with np.errstate(divide="ignore", invalid="ignore"):
        d = h / np.tan(-pitch)
    fx, fy = cx + d * dx, cy + d * dy
    grid = (np.abs(fx - np.round(fx)) < 0.03) | (np.abs(fy - np.round(fy)) < 0.03)
    stage = (np.abs(fx - TX) < 2.5) & (np.abs(fy - TY) < 1.0)
    img[floor] = (150, 120, 100)
    img[floor & grid] = (120, 95, 80)
    img[floor & stage] = (120, 60, 80)
    # 天井
    ceil = z > CEIL
    img[ceil] = (235, 232, 226)
    # 遠くを少し暗くして奥行きを出す
    shade = np.clip(1.1 - np.where(floor, d, dist) / 40, 0.6, 1.0)[..., None]
    image = Image.fromarray(np.clip(img * shade, 0, 255).astype(np.uint8))
    draw = ImageDraw.Draw(image)
    labels = [
        ("高砂", TX, TY),
        ("入口", W_M / 2, D_M),
        ("新郎側", 0, cy),
        ("新婦側", W_M, cy),
    ]
    for text, lx, ly in labels:
        a = math.atan2(lx - cx, -(ly - cy))
        x = (a / (2 * math.pi) + 0.5) * OUT_W
        draw.text((x, OUT_H * 0.44), text, font=FONT, fill=(60, 40, 50), anchor="mm")
    return image


for i, p in enumerate(SPEC["points"], start=1):
    out = ROOT / "panoramas" / f"{i}.webp"
    out.parent.mkdir(exist_ok=True)
    render(p["x"] * W_M, p["y"] * D_M, p["heightM"]).save(out, "WEBP", quality=80)
    print(out, out.stat().st_size)
